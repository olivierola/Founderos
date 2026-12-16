import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

// Une scène 3D de Cyberbuild : un JSON écrit par l'agent (primitives, profils
// tournés ou extrudés, groupes, matériaux, lumières) devient une scène three.js.

type V3 = [number, number, number];
interface MaterialSpec { color?: string; metalness?: number; roughness?: number; opacity?: number; emissive?: string; emissiveIntensity?: number; flatShading?: boolean }
export interface ObjectSpec {
  name?: string; type: string; position?: V3; rotation?: V3; scale?: V3 | number; material?: MaterialSpec; children?: ObjectSpec[];
  size?: number[]; radius?: number; radiusTop?: number; radiusBottom?: number; height?: number; tube?: number; length?: number;
  points?: Array<[number, number]>; shape?: Array<[number, number]>; depth?: number; bevel?: number;
}
export interface SceneSpec {
  background?: string;
  camera?: { position?: V3; target?: V3; fov?: number };
  lights?: Array<{ type: string; position?: V3; intensity?: number; color?: string; castShadow?: boolean; groundColor?: string }>;
  ground?: { color?: string; size?: number } | false;
  objects?: ObjectSpec[];
}

export function parseScene(text: string): { spec: SceneSpec | null; error: string | null } {
  try {
    const spec = JSON.parse(text.replace(/^```(?:json)?\s*|```\s*$/g, "")) as SceneSpec;
    if (!spec || typeof spec !== "object") return { spec: null, error: "la scène n'est pas un objet JSON" };
    return { spec, error: null };
  } catch (e) {
    return { spec: null, error: e instanceof Error ? e.message : String(e) };
  }
}

const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const deg = (v: number) => (v * Math.PI) / 180;

function geometry(o: ObjectSpec): THREE.BufferGeometry | null {
  const s = Array.isArray(o.size) ? o.size : [];
  switch (o.type) {
    case "box": return new THREE.BoxGeometry(num(s[0], 1), num(s[1], 1), num(s[2], 1));
    case "roundedBox": {
      const [x, y, z] = [num(s[0], 1), num(s[1], 1), num(s[2], 1)];
      return new RoundedBoxGeometry(x, y, z, 4, Math.min(num(o.radius, 0.05), Math.min(x, y, z) / 2 - 1e-4));
    }
    case "sphere": return new THREE.SphereGeometry(num(o.radius, 0.5), 48, 32);
    case "cylinder": return new THREE.CylinderGeometry(num(o.radiusTop, num(o.radius, 0.5)), num(o.radiusBottom, num(o.radius, 0.5)), num(o.height, 1), 48);
    case "cone": return new THREE.ConeGeometry(num(o.radius, 0.5), num(o.height, 1), 48);
    case "torus": return new THREE.TorusGeometry(num(o.radius, 0.5), num(o.tube, 0.15), 24, 72);
    case "capsule": return new THREE.CapsuleGeometry(num(o.radius, 0.3), num(o.length, 1), 8, 24);
    case "plane": return new THREE.PlaneGeometry(num(s[0], 1), num(s[1], 1));
    case "lathe": {
      const pts = (o.points ?? []).filter((p) => Array.isArray(p)).map(([r, y]) => new THREE.Vector2(Math.max(0, num(r, 0)), num(y, 0)));
      return pts.length >= 2 ? new THREE.LatheGeometry(pts, 72) : null;
    }
    case "extrude": {
      const pts = (o.shape ?? []).filter((p) => Array.isArray(p)).map(([x, y]) => new THREE.Vector2(num(x, 0), num(y, 0)));
      if (pts.length < 3) return null;
      const bevel = num(o.bevel, 0);
      const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: num(o.depth, 0.1), bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 24 });
      g.center();
      return g;
    }
    default: return null;
  }
}

function material(m: MaterialSpec | undefined, doubleSided: boolean): THREE.Material {
  const opacity = num(m?.opacity, 1);
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(m?.color ?? "#cccccc"),
    metalness: Math.max(0, Math.min(1, num(m?.metalness, 0.1))),
    roughness: Math.max(0, Math.min(1, num(m?.roughness, 0.6))),
    transparent: opacity < 1, opacity,
    emissive: m?.emissive ? new THREE.Color(m.emissive) : new THREE.Color(0x000000),
    emissiveIntensity: num(m?.emissiveIntensity, m?.emissive ? 1 : 0),
    flatShading: !!m?.flatShading,
    side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
}

function place(obj: THREE.Object3D, o: ObjectSpec) {
  if (Array.isArray(o.position)) obj.position.set(num(o.position[0], 0), num(o.position[1], 0), num(o.position[2], 0));
  if (Array.isArray(o.rotation)) obj.rotation.set(deg(num(o.rotation[0], 0)), deg(num(o.rotation[1], 0)), deg(num(o.rotation[2], 0)));
  if (typeof o.scale === "number") obj.scale.setScalar(o.scale);
  else if (Array.isArray(o.scale)) obj.scale.set(num(o.scale[0], 1), num(o.scale[1], 1), num(o.scale[2], 1));
  obj.name = o.name ?? o.type;
}

/** Chaque objet garde son chemin dans la scène (userData.path) : le Studio s'en sert pour le choisir d'un clic. */
function make(o: ObjectSpec, path: number[]): THREE.Object3D | null {
  if (!o || typeof o !== "object" || path.length > 9) return null;
  if (o.type === "group") {
    const g = new THREE.Group();
    (o.children ?? []).forEach((c, i) => { const child = make(c, [...path, i]); if (child) g.add(child); });
    place(g, o);
    g.userData.path = path;
    return g;
  }
  const geo = geometry(o);
  if (!geo) return null;
  const mesh = new THREE.Mesh(geo, material(o.material, o.type === "plane" || o.type === "lathe"));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  place(mesh, o);
  mesh.userData.path = path;
  return mesh;
}

// L'environnement lumineux (reflets) : calculé une fois par moteur, pas à chaque retouche.
const envs = new WeakMap<THREE.WebGLRenderer, THREE.Texture>();
const sharedEnvs = new WeakSet<THREE.Texture>();
function environment(renderer: THREE.WebGLRenderer): THREE.Texture {
  let t = envs.get(renderer);
  if (!t) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    t = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    envs.set(renderer, t);
    sharedEnvs.add(t);
  }
  return t;
}

export interface Built { scene: THREE.Scene; camera: THREE.PerspectiveCamera; target: THREE.Vector3; root: THREE.Group }

export function buildScene(spec: SceneSpec, aspect: number, renderer?: THREE.WebGLRenderer): Built {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(spec.background ?? "#f2efe9");
  if (renderer) {
    scene.environment = environment(renderer);
    scene.environmentIntensity = 0.45;
  }
  const lights = spec.lights?.length ? spec.lights : [{ type: "ambient", intensity: 0.5 }, { type: "directional", position: [5, 8, 4] as V3, intensity: 1.6, castShadow: true }];
  for (const l of lights) {
    const color = new THREE.Color(l.color ?? "#ffffff");
    const intensity = num(l.intensity, 1);
    let light: THREE.Light | null = null;
    if (l.type === "ambient") light = new THREE.AmbientLight(color, intensity);
    else if (l.type === "hemisphere") light = new THREE.HemisphereLight(color, new THREE.Color(l.groundColor ?? "#888888"), intensity);
    else if (l.type === "directional") {
      const d = new THREE.DirectionalLight(color, intensity);
      if (l.castShadow !== false) {
        d.castShadow = true;
        d.shadow.mapSize.set(2048, 2048);
        d.shadow.camera.left = -6; d.shadow.camera.right = 6; d.shadow.camera.top = 6; d.shadow.camera.bottom = -6;
        d.shadow.bias = -0.0004;
        d.shadow.normalBias = 0.02;
      }
      light = d;
    } else if (l.type === "point") { const p = new THREE.PointLight(color, intensity, 0, 2); p.castShadow = !!l.castShadow; light = p; }
    else if (l.type === "spot") { const s = new THREE.SpotLight(color, intensity, 0, Math.PI / 6, 0.4, 2); s.castShadow = l.castShadow !== false; light = s; }
    if (!light) continue;
    if (Array.isArray(l.position)) light.position.set(num(l.position[0], 0), num(l.position[1], 0), num(l.position[2], 0));
    scene.add(light);
  }
  if (spec.ground !== false) {
    const size = num(spec.ground?.size, 14);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshStandardMaterial({ color: new THREE.Color(spec.ground?.color ?? "#e7e1d8"), roughness: 0.95 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    ground.name = "sol";
    scene.add(ground);
  }
  const root = new THREE.Group();
  root.name = "oeuvre";
  (Array.isArray(spec.objects) ? spec.objects : []).forEach((o, i) => { const m = make(o, [i]); if (m) root.add(m); });
  scene.add(root);

  const cam = spec.camera ?? {};
  const camera = new THREE.PerspectiveCamera(num(cam.fov, 40), aspect, 0.01, 500);
  const target = Array.isArray(cam.target) ? new THREE.Vector3(num(cam.target[0], 0), num(cam.target[1], 0), num(cam.target[2], 0)) : new THREE.Vector3(0, 0.5, 0);
  if (Array.isArray(cam.position)) camera.position.set(num(cam.position[0], 3), num(cam.position[1], 2), num(cam.position[2], 4));
  else {
    const box = new THREE.Box3().setFromObject(root);
    const c = box.getCenter(new THREE.Vector3());
    const r = Math.max(0.5, box.getSize(new THREE.Vector3()).length());
    target.copy(c);
    camera.position.set(c.x + r * 0.9, c.y + r * 0.6, c.z + r * 1.1);
  }
  camera.lookAt(target);
  return { scene, camera, target, root };
}

export function newRenderer(canvas?: HTMLCanvasElement): THREE.WebGLRenderer {
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, alpha: false });
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFSoftShadowMap;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 1.05;
  r.outputColorSpace = THREE.SRGBColorSpace;
  return r;
}

export function disposeScene(scene: THREE.Scene) {
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else mat?.dispose();
  });
  if (scene.environment && !sharedEnvs.has(scene.environment)) scene.environment.dispose();
}

// Les vignettes : un seul contexte WebGL pour toutes, une image par contenu.
let thumbRenderer: THREE.WebGLRenderer | null = null;
const thumbs = new Map<string, string>();

export function sceneThumbnail(text: string, width = 480, height = 300): string | null {
  const key = `${width}x${height}:${text}`;
  const hit = thumbs.get(key);
  if (hit) return hit;
  const { spec } = parseScene(text);
  if (!spec) return null;
  try {
    thumbRenderer ??= newRenderer(document.createElement("canvas"));
    thumbRenderer.setPixelRatio(1);
    thumbRenderer.setSize(width, height, false);
    const b = buildScene(spec, width / height, thumbRenderer);
    thumbRenderer.render(b.scene, b.camera);
    const url = thumbRenderer.domElement.toDataURL("image/png");
    disposeScene(b.scene);
    if (thumbs.size > 60) thumbs.delete(thumbs.keys().next().value!);
    thumbs.set(key, url);
    return url;
  } catch {
    return null;
  }
}
