// Le rendu serveur des scènes 3D : le constructeur de scène du Studio
// (src/features/cyberbuild/render/scene3d.ts, avec three) empaqueté par esbuild
// pour le navigateur sans écran, pour que la critique et l'outil « look » voient
// une scène sans que personne n'ait ouvert le Studio.
//
// Le paquet se fait une fois, au premier rendu. Sans la source du front ni three
// (une image Docker du seul backend), il n'y a pas de rendu serveur : la capture
// envoyée par le Studio prend le relais. CYBER_SCENE3D_SOURCE désigne un autre
// scene3d.ts.

import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

let bundle: Promise<string | null> | null = null;

function findUp(from: string, rel: string): string | null {
  let dir = from;
  for (let i = 0; i < 8; i++) {
    const f = path.join(dir, rel);
    if (existsSync(f)) return f;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

async function makeBundle(): Promise<string | null> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const source = process.env.CYBER_SCENE3D_SOURCE || findUp(here, path.join("src", "features", "cyberbuild", "render", "scene3d.ts"));
  if (!source || !existsSync(source)) return null;
  const three = findUp(path.dirname(source), path.join("node_modules", "three", "package.json"));
  if (!three) return null;
  const esbuild = await import("esbuild").catch(() => null);
  if (!esbuild) return null;
  const entry = [
    `import { parseScene, buildScene, newRenderer } from ${JSON.stringify("./" + path.basename(source))};`,
    "(window as any).__cyberScene = (text: string, w: number, h: number) => {",
    "  const { spec, error } = parseScene(text);",
    "  if (!spec) return error || \"scène illisible\";",
    "  const canvas = document.createElement(\"canvas\");",
    "  canvas.width = w; canvas.height = h; canvas.style.display = \"block\";",
    "  document.body.appendChild(canvas);",
    "  const r = newRenderer(canvas); r.setPixelRatio(1); r.setSize(w, h, false);",
    "  const b = buildScene(spec, w / h, r); r.render(b.scene, b.camera);",
    "  return \"ok\";",
    "};",
  ].join("\n");
  const out = await esbuild.build({
    stdin: { contents: entry, resolveDir: path.dirname(source), loader: "ts", sourcefile: "cyber-scene.ts" },
    bundle: true, format: "iife", minify: true, write: false, target: "es2020", logLevel: "silent",
    nodePaths: [path.dirname(path.dirname(three))],
  });
  return out.outputFiles[0]?.text ?? null;
}

/** Le script qui dessine une scène dans la page (null si le rendu serveur n'est pas possible ici). */
export async function sceneScript(): Promise<string | null> {
  bundle ??= makeBundle().catch((e) => {
    console.warn(`[cyberbuild] rendu 3D serveur indisponible : ${e instanceof Error ? e.message : String(e)}`);
    return null;
  });
  return bundle;
}

/** Une page HTML qui rend la scène à la taille donnée ; body[data-ready] quand c'est dessiné, body[data-error] sinon. */
export async function sceneHtml(text: string, w: number, h: number): Promise<string | null> {
  const js = await sceneScript();
  if (!js) return null;
  const code = js.replace(/<\/script/gi, "<\\/script");
  const data = JSON.stringify(text).replace(/</g, "\\u003c");
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#fff;width:${w}px;height:${h}px;overflow:hidden}</style></head><body data-wait="1"><script>${code}</script><script>(function(){var r;try{r=window.__cyberScene(${data},${w},${h})}catch(e){r=String(e&&e.message||e)}if(r==="ok")document.body.dataset.ready="1";else document.body.dataset.error="la scène 3D ne se construit pas : "+r})()</script></body></html>`;
}
