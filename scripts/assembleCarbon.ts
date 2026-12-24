// Builds the optional Carbon pack into dist/carbon. It extracts over the base themes and the templates pack, so it runs
// after assembleForgejo.ts and reads the files that one wrote.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const source = join(root, "carbon");
const dist = join(root, "dist");
const output = join(dist, "carbon");
const css = join(output, "public", "assets", "css");

rmSync(output, { recursive: true, force: true });
mkdirSync(css, { recursive: true });
cpSync(join(source, "public"), join(output, "public"), { recursive: true });
cpSync(join(source, "templates"), join(output, "templates"), { recursive: true });

const contentVersion = (...files: string[]): string => {
  const hash = createHash("sha256");
  for (const file of files) hash.update(readFileSync(file));
  return hash.digest("hex").slice(0, 10);
};

type Scheme = "light" | "dark";
const declarations = (scheme: Scheme): string => {
  const body = /:root\s*\{([^{}]*)\}/.exec(readFileSync(join(source, "styles", `tokens-${scheme}.css`), "utf-8"))?.[1];
  if (!body) throw new Error(`No :root rule in tokens-${scheme}.css`);
  return body.trim();
};
const tokens = { light: declarations("light"), dark: declarations("dark") };
const styles = readFileSync(join(source, "styles", "carbon.css"), "utf-8").replaceAll("@dark-tokens;", tokens.dark);
if (styles.includes("@dark-tokens")) throw new Error("carbon.css still has a @dark-tokens rule");

const importBase = (scheme: Scheme, condition = ""): string =>
  `@import "./theme-github-${scheme}.css?v=${contentVersion(join(dist, `theme-github-${scheme}.css`))}"${condition};\n`;
const media = (scheme: Scheme): string => `(prefers-color-scheme: ${scheme})`;
const write = (name: string, imports: string, variables: string): void => {
  const label = name[0]!.toUpperCase() + name.slice(1);
  const meta = `gitea-theme-meta-info { --theme-color-scheme: ${name}; --theme-display-name: "Carbon ${label}"; }\n`;
  writeFileSync(join(css, `theme-carbon-${name}.css`), imports + meta + variables + styles);
};
for (const scheme of ["light", "dark"] as const) write(scheme, importBase(scheme), `:root { ${tokens[scheme]} }\n`);
write(
  "auto",
  importBase("light", ` ${media("light")}`) + importBase("dark", ` ${media("dark")}`),
  (["light", "dark"] as const).map(scheme => `@media ${media(scheme)} { :root { ${tokens[scheme]} } }\n`).join("")
);

// The templates pack versions the theme link with the content of its own themes. Add that of the Carbon themes, so a
// browser fetches a changed one.
const headStyle = readFileSync(join(dist, "forgejo", "templates", "base", "head_style.tmpl"), "utf-8");
const themeLink = /(css\/theme-\{\{[^"]+\}\}\.css\?v=\{\{AssetVersion\}\}-[0-9a-f]+)"/;
if (!themeLink.test(headStyle)) throw new Error("No theme stylesheet link to version in head_style.tmpl");
const version = contentVersion(...readdirSync(css).map(file => join(css, file)));
mkdirSync(join(output, "templates", "base"), { recursive: true });
writeFileSync(join(output, "templates", "base", "head_style.tmpl"), headStyle.replace(themeLink, `$1-${version}"`));

// Version the other asset links with their content, as assembleForgejo.ts does. A file is in this pack or in the
// templates pack.
const asset = (path: string): string => {
  const own = join(output, "public", "assets", path);
  return existsSync(own) ? own : join(dist, "forgejo", "public", "assets", path);
};
const stampAssetLinks = (directory: string): void => {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) stampAssetLinks(path);
    else if (entry.name.endsWith(".tmpl")) {
      const template = readFileSync(path, "utf-8");
      const stamped = template.replace(
        /\{\{AssetUrlPrefix\}\}\/((?:css|js)\/[^"'?\s]+\.(?:css|js))(?!\?)/g,
        (link, file: string) => `${link}?v=${contentVersion(asset(file))}`
      );
      if (stamped !== template) writeFileSync(path, stamped);
    }
  }
};
stampAssetLinks(join(output, "templates"));
