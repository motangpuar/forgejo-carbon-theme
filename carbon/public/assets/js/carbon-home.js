// Home for visitors: public repositories, their latest commits, languages and images, read from the API of this server.
// Home for signed-in users: tiles from their own repository page and, without any activity, the latest public commits.
const root = document.getElementById("carbon-home");
const api = `${root.dataset.base}/api/v1`;
const language = document.documentElement.lang || "en";
const COMMIT_REPOS = 8; // repositories to read commits from
const COMMITS = 10; // commits to show
const PER_REPO = 3; // commits from each, so one busy repository does not fill the list

const list = name => (root.dataset.page ? document : root).querySelector(`[data-list="${name}"]`);
const date = value => new Date(value).toLocaleDateString(language, { day: "numeric", month: "short", year: "numeric" });
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
// Without the login cookie, so the API returns public data only.
const get = async path => {
  const response = await fetch(api + path, { credentials: "omit" });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response;
};

async function loadRepos(filter = "") {
  const repos = [];
  for (let page = 1; ; page++) {
    const response = await get(`/repos/search?sort=updated&order=desc&limit=50&page=${page}${filter}`);
    const { data } = await response.json();
    repos.push(...data);
    if (!data.length || repos.length >= Number(response.headers.get("X-Total-Count"))) return repos;
  }
}

function drawNames(repos) {
  list("repos").replaceChildren(
    ...repos.map(repo =>
      el(
        "li",
        {},
        el(
          "a",
          { href: repo.html_url, title: repo.description },
          el("span", { textContent: repo.name }),
          el("span", { textContent: repo.language })
        )
      )
    )
  );
  if (!repos.length) list("repos").append(el("li", { className: "carbon-note", textContent: "No match" }));
}

function drawRecent(repos) {
  list("recent").replaceChildren(
    ...repos.map(repo =>
      el(
        "li",
        {},
        el("a", { href: repo.html_url, textContent: repo.name }),
        el("p", { textContent: repo.description }),
        el(
          "div",
          { className: "carbon-meta" },
          el("span", {
            textContent: [repo.private && "Private", repo.language, date(repo.updated_at)]
              .filter(Boolean)
              .join(" \u00b7 "),
          })
        )
      )
    )
  );
}

async function drawCommits(repos) {
  const results = await Promise.allSettled(
    repos
      .filter(repo => !repo.empty)
      .slice(0, COMMIT_REPOS)
      .map(async repo => {
        const response = await get(
          `/repos/${repo.full_name}/commits?limit=${PER_REPO}&stat=false&files=false&verification=false`
        );
        return (await response.json()).map(entry => ({
          repo,
          url: entry.html_url,
          sha: entry.sha,
          when: entry.commit.committer.date,
          title: entry.commit.message.split("\n")[0],
        }));
      })
  );
  const commits = results
    .flatMap(result => result.value ?? [])
    .sort((a, b) => new Date(b.when) - new Date(a.when))
    .slice(0, COMMITS);
  const days = Map.groupBy
    ? Map.groupBy(commits, commit => date(commit.when))
    : commits.reduce(
        (map, commit) => map.set(date(commit.when), [...(map.get(date(commit.when)) ?? []), commit]),
        new Map()
      );
  list("commits").replaceChildren(
    ...[...days].flatMap(([day, entries]) => [
      el("h3", { textContent: day }),
      el(
        "ul",
        {},
        ...entries.map(commit =>
          el(
            "li",
            {},
            el("a", { href: commit.url, textContent: commit.title }),
            el("a", {
              className: "sha",
              href: commit.url,
              textContent: commit.sha.slice(0, 7),
              ariaLabel: `Commit ${commit.sha.slice(0, 7)}`,
            }),
            el("a", { className: "repo", href: commit.repo.html_url, textContent: commit.repo.name })
          )
        )
      ),
    ])
  );
  if (!commits.length) list("commits").append(el("p", { className: "carbon-note", textContent: "No commits yet" }));
}

function drawOwner(owner) {
  const part = name => root.querySelector(`[data-owner="${name}"]`);
  part("avatar").src = owner.avatar_url;
  part("name").textContent = owner.full_name || owner.login;
  part("link").href = `${owner.html_url}?tab=repositories`;
  part("name").parentElement.hidden = false;
}

function drawLanguages(repos) {
  const counts = new Map();
  for (const repo of repos) if (repo.language) counts.set(repo.language, (counts.get(repo.language) ?? 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1]);
  if (!top.length) return;
  list("languages").replaceChildren(
    ...top.map(([name, count]) => {
      const bar = el("i");
      bar.style.setProperty("--part", `${(100 * count) / repos.length}%`);
      return el(
        "li",
        {},
        el("span", { textContent: name }),
        el("span", { textContent: count === 1 ? "1 repository" : `${count} repositories` }),
        bar
      );
    })
  );
  list("languages").parentElement.hidden = false;
}

async function drawImages(owner) {
  const packages = await (await get(`/packages/${owner.login}?type=container&limit=50`)).json();
  // Only images linked to a public repository.
  const images = new Map(
    packages.filter(entry => entry.repository && !entry.repository.private).map(entry => [entry.name, entry])
  );
  if (!images.size) return;
  list("images").replaceChildren(
    ...[...images.keys()].map(name =>
      el(
        "li",
        {},
        el("a", { href: `${owner.html_url}/-/packages/container/${encodeURIComponent(name)}`, textContent: name })
      )
    )
  );
  list("images").parentElement.hidden = false;
}

// The signed-in user's own repository page, with the login cookie: it lists their private repositories, which the API does not.
async function loadOwnRepos() {
  const response = await fetch(root.dataset.repos);
  if (!response.ok) throw new Error(`repositories: ${response.status}`);
  const page = new DOMParser().parseFromString(await response.text(), "text/html");
  return [...page.querySelectorAll(".flex-item:has(a.name)")].map(item => ({
    name: item.querySelector("a.name").textContent.trim(),
    html_url: item.querySelector("a.name").getAttribute("href"),
    description: item.querySelector(".flex-item-body")?.textContent.trim() ?? "",
    language: item.querySelector('a[href*="language="]')?.textContent.trim() ?? "",
    private: [...item.querySelectorAll(".flex-item-title .label")].some(
      label => label.textContent.trim() === "Private"
    ),
    updated_at: item.querySelector("relative-time")?.getAttribute("datetime"),
  }));
}

async function dashboard() {
  const commits = list("commits");
  const hint = [...(commits?.childNodes ?? [])]; // Forgejo's text for an account without activity
  commits?.replaceChildren(el("p", { className: "carbon-note", textContent: "Loading" }));
  await Promise.allSettled([drawOwnRepos(), commits && drawOwnCommits().catch(() => commits.replaceChildren(...hint))]);
}

async function drawOwnRepos() {
  const repos = await loadOwnRepos();
  if (repos.length) {
    drawRecent(repos.slice(0, 6));
    list("recent").parentElement.hidden = false;
  }
}

async function drawOwnCommits() {
  const repos = await loadRepos(`&uid=${root.dataset.uid}&exclusive=true`);
  if (!repos.length) throw new Error("no public repositories");
  await drawCommits(repos);
  document.getElementById("github-home-feed-title").textContent = "Latest public commits";
}

async function visitors() {
  try {
    const repos = await loadRepos();
    drawNames(repos);
    drawRecent(repos.slice(0, 4));
    drawLanguages(repos);
    const filter = root.querySelector("input");
    filter.addEventListener("input", () => {
      const words = filter.value.toLowerCase().split(/\s+/).filter(Boolean);
      drawNames(
        repos.filter(repo =>
          words.every(word => `${repo.name} ${repo.description} ${repo.language}`.toLowerCase().includes(word))
        )
      );
    });
    // The owner card and the images describe one account, so a server with several owners leaves them out.
    const owner = new Set(repos.map(repo => repo.owner.id)).size === 1 && repos[0].owner;
    if (owner) drawOwner(owner);
    await Promise.allSettled([drawCommits(repos), owner && drawImages(owner)]);
  } catch {
    list("recent").replaceChildren(
      el("li", { className: "carbon-note", textContent: "The list did not load. Use Explore in the header." })
    );
    list("commits").replaceChildren();
  }
}

if (root.dataset.page === "dashboard") await dashboard();
else await visitors();
