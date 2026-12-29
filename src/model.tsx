import {
  modelDigest,
  objectPath,
  readPart,
  type ModelPart,
} from "./model-part";
import { useEffect, useRef, useState } from "react";
import {
  AnimationMixer,
  Raycaster,
  Vector2,
  Box3Helper,
  InstancedMesh,
  Matrix4,
  SkinnedMesh,
  Box3,
  DirectionalLight,
  HemisphereLight,
  LoadingManager,
  Mesh,
  PerspectiveCamera,
  Scene,
  Texture,
  Vector3,
  WebGLRenderer,
  type Object3D,
  type Material,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { MeshStandardMaterial } from "three";
import { RotateCcw, Box, Minus, Plus, Play, Pause } from "lucide-react";
import type { Attachment } from "./media";
function dispose(root: Object3D) {
  root.traverse((node) => {
    if (node instanceof Mesh) {
      node.geometry.dispose();
      for (const mat of [node.material].flat() as Material[]) {
        for (const v of Object.values(mat))
          if (v instanceof Texture) {
            v.dispose();
            v.image?.close?.();
          }
        mat.dispose();
      }
    }
  });
}
function embeddedManager() {
  const manager = new LoadingManager();
  manager.setURLModifier((url) => {
    if (!/^(blob:|data:)/i.test(url))
      throw Error(
        "Use a self-contained GLB with embedded textures and buffers.",
      );
    return url;
  });
  return manager;
}

async function loadGltf(data: ArrayBuffer, manager: LoadingManager) {
  let failed = false;
  manager.onError = () => {
    failed = true;
  };
  const gltf = await new GLTFLoader(manager).parseAsync(data, "");
  if (failed) {
    dispose(gltf.scene);
    throw Error("Use a self-contained model with readable embedded textures.");
  }
  return gltf;
}
async function loadModel(item: Attachment, limit = 100 * 1024 * 1024) {
  if ((item.file?.size ?? 0) > limit)
    throw Error("Models over 100 MB need an external viewer.");
  const source = item.file ?? (await fetch(item.url));
  if (
    source instanceof Response &&
    (!source.ok || Number(source.headers.get("content-length")) > limit)
  ) {
    await source.body?.cancel();
    throw Error("Model unavailable or too large.");
  }
  const data = await source.arrayBuffer();
  if (data.byteLength > limit) throw Error("Model too large.");
  const ext = item.name.split(".").pop()?.toLowerCase();
  const manager = embeddedManager();
  const decoder = new TextDecoder();
  if (decoder.decode(data.slice(0, 40)).startsWith("version https://git-lfs"))
    throw Error(
      "This is an LFS pointer. Download the model from Git LFS first.",
    );
  const gltf =
    ext === "glb" || ext === "gltf" ? await loadGltf(data, manager) : null;
  const model =
    gltf?.scene ??
    (ext === "obj"
      ? new OBJLoader(manager).parse(decoder.decode(data))
      : new Mesh(
          new STLLoader(manager).parse(data),
          new MeshStandardMaterial({ color: 0xc2cec9 }),
        ));

  return {
    model,
    animations: gltf?.animations,
    parser: gltf?.parser,
    digest:
      gltf && limit === 100 * 1024 * 1024 ? await modelDigest(data) : undefined,
  };
}
export function ChatModel(props: Parameters<typeof Model>[0]) {
  const panel = useRef<HTMLDivElement>(null);
  const [visible, set] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => set(entry.isIntersecting),
      { rootMargin: "200px" },
    );
    observer.observe(panel.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={panel}>
      {visible || props.focus ? (
        <Model {...props} />
      ) : (
        <div className="modelview">
          <div className="viewport" />
          <div className="row modeltools">
            <small>3D preview</small>
          </div>
        </div>
      )}
    </div>
  );
}
export function Model({
  item,
  pick,
  focus,
  build,
}: {
  pick?: (part: string, object?: ModelPart) => void;
  focus?: { object: ModelPart; view: unknown };
} & (
  { item: Attachment; build?: never } | { item?: never; build: () => Object3D }
)) {
  const selected = useRef(focus?.object);
  selected.current = focus?.object;
  const reveal = useRef<(part?: ModelPart) => void>(() => {});
  const [unavailable, missing] = useState(false);
  const [caption, show] = useState("");
  useEffect(() => reveal.current(focus?.object), [focus?.view]);
  const picked = useRef(pick);
  picked.current = pick;
  const host = useRef<HTMLDivElement>(null);
  const controls = useRef<(mode: string) => void>(() => {});
  const [info, setInfo] = useState("Loading model..."),
    [error, fail] = useState(""),
    [animated, animate] = useState(false),
    [playing, play] = useState(false),
    [wire, setWire] = useState(false);
  useEffect(() => {
    const div = host.current!;
    let disposed = false,
      renderer: WebGLRenderer | undefined,
      orbit: OrbitControls | undefined,
      frame = 0,
      resize: ResizeObserver | undefined;
    const scene = new Scene();
    async function start() {
      const { model, animations, parser, digest } = build
        ? {
            model: build(),
            animations: undefined,
            parser: undefined,
            digest: undefined,
          }
        : await loadModel(item);
      if (disposed) {
        dispose(model);
        return;
      }
      scene.add(model);
      const bounds = new Box3().setFromObject(model);
      const center = bounds.getCenter(new Vector3()),
        size = bounds.getSize(new Vector3()).length();
      if (!Number.isFinite(size) || size <= 0)
        throw Error("No visible geometry found.");
      model.position.sub(center);
      let tris = 0;
      model.traverse((o) => {
        if (o instanceof Mesh)
          tris +=
            (o.geometry.index?.count ?? o.geometry.attributes.position.count) /
            3;
      });
      const camera = new PerspectiveCamera(38, 1, size / 1000, size * 100);
      camera.position.set(0.9, 0.6, 1.3).multiplyScalar(size);
      const key = new DirectionalLight(0xfff4dd, 2.1);
      key.position.set(4, 7, 5);
      const rim = new DirectionalLight(0xbfdfff, 1.3);
      rim.position.set(-5, 2, -3);
      scene.add(key, rim, new HemisphereLight(0xffffff, 0x958c89, 1.6));
      try {
        renderer = new WebGLRenderer({ antialias: true, alpha: true });
      } catch {
        throw Error(
          "3D requires WebGL 2. Enable hardware acceleration or open the file in a 3D viewer.",
        );
      }
      const canvas = renderer.domElement;
      canvas.setAttribute(
        "aria-label",
        "3D model. Drag to rotate and scroll to zoom.",
      );
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
      div.appendChild(canvas);
      orbit = new OrbitControls(camera, canvas);
      orbit.minDistance = size * 0.15;
      orbit.maxDistance = size * 8;
      const draw = () => renderer?.render(scene, camera);

      const meshes: Mesh[] = [];
      model.traverse((o) => {
        if (o instanceof Mesh) meshes.push(o);
      });
      const label = (o: Mesh) =>
        (o.name || o.parent?.name || "Mesh") + " #" + (meshes.indexOf(o) + 1);
      let helper: Box3Helper | undefined;
      let tracked: (() => void) | undefined;
      function clear() {
        if (helper) {
          scene.remove(helper);
          helper.dispose();
          helper = undefined;
        }
        tracked = undefined;
        show("");
        missing(false);
      }
      function identity(mesh: Mesh, instance?: number) {
        if (!digest || !parser) return;
        const indices: number[] = [];
        let node: Object3D = mesh;
        let index: number | undefined;
        while (node !== model && node.parent) {
          index ??= parser.associations.get(node)?.nodes;
          indices.unshift(node.parent.children.indexOf(node));
          node = node.parent;
        }
        const original =
          index !== undefined ? parser.json.nodes?.[index]?.name : undefined;
        const title =
          String(
            typeof original === "string"
              ? original
              : mesh.name || mesh.parent?.name || "Object",
          )
            .replace(/[\x00-\x1f]/g, " ")
            .trim()
            .slice(0, 92) || "Object";
        const part =
          title +
          " #" +
          (meshes.indexOf(mesh) + 1) +
          (instance !== undefined ? " / instance " + (instance + 1) : "");
        return readPart({
          path: "scene/" + indices.join("/"),
          label: part,
          digest,
          instance,
        });
      }
      function highlight(mesh: Mesh, part?: ModelPart, focus = false) {
        clear();
        const box = new Box3();
        const matrix = new Matrix4();
        tracked = () => {
          mesh.updateWorldMatrix(true, false);
          if (mesh instanceof SkinnedMesh) {
            mesh.computeBoundingBox();
            if (mesh.boundingBox)
              box.copy(mesh.boundingBox).applyMatrix4(mesh.matrixWorld);
          } else {
            if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
            if (!mesh.geometry.boundingBox) return;
            if (mesh instanceof InstancedMesh && part?.instance !== undefined) {
              mesh.getMatrixAt(part.instance, matrix);
              matrix.premultiply(mesh.matrixWorld);
            } else matrix.copy(mesh.matrixWorld);
            box.copy(mesh.geometry.boundingBox).applyMatrix4(matrix);
          }
        };
        tracked();
        const span = box.getSize(new Vector3()).length();
        if (!Number.isFinite(span) || !span) return;
        helper = new Box3Helper(box, 0xf2ba62);
        for (const m of [helper.material].flat()) m.depthTest = false;
        helper.renderOrder = 10;
        scene.add(helper);
        show(part?.label ?? label(mesh));
        if (focus && orbit) {
          const direction = camera.position
            .clone()
            .sub(orbit.target)
            .normalize();
          box.getCenter(orbit.target);
          orbit.minDistance = size * 0.0015;
          camera.position
            .copy(orbit.target)
            .addScaledVector(direction, Math.max(span * 2.4, size * 0.01));
          orbit.update();
        }
        draw();
      }
      reveal.current = (point) => {
        const value = point ?? item?.mark?.object;
        if (!value) {
          clear();
          const prior = meshes.find((o) => label(o) === item?.mark?.part);
          if (prior) highlight(prior);
          draw();
          return;
        }
        const part = readPart(value);
        if (part && part.digest === digest) {
          let node: Object3D | undefined = model;
          for (const step of part.path.split("/").slice(1))
            node = node?.children[Number(step)];
          if (
            node instanceof Mesh &&
            (node instanceof InstancedMesh
              ? part.instance !== undefined && part.instance < node.count
              : part.instance === undefined)
          ) {
            const exact = identity(node, part.instance);
            if (
              exact &&
              exact.label === part.label &&
              objectPath(exact) === objectPath(part)
            ) {
              highlight(node, part, true);
              return;
            }
          }
        }
        clear();
        missing(true);
        draw();
      };
      reveal.current(selected.current);
      let start = [0, 0];
      canvas.onpointerdown = (e) => {
        start = [e.clientX, e.clientY];
      };
      canvas.onpointerup = (e) => {
        if (
          !picked.current ||
          e.button !== 0 ||
          Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 4
        )
          return;
        const rect = canvas.getBoundingClientRect();
        const ray = new Raycaster();
        ray.setFromCamera(
          new Vector2(
            (2 * (e.clientX - rect.left)) / rect.width - 1,
            1 - (2 * (e.clientY - rect.top)) / rect.height,
          ),
          camera,
        );
        const hit = ray.intersectObjects(meshes, false)[0];
        if (hit?.object instanceof Mesh) {
          const part = identity(hit.object, hit.instanceId);
          highlight(hit.object, part);
          picked.current(part?.label ?? label(hit.object), part);
        }
      };
      orbit.addEventListener("change", draw);
      resize = new ResizeObserver(() => {
        if (!div.clientHeight) return;
        camera.aspect = div.clientWidth / div.clientHeight;
        camera.updateProjectionMatrix();
        renderer?.setSize(div.clientWidth, div.clientHeight);
        draw();
      });
      resize.observe(div);
      const mixer = new AnimationMixer(model);
      if (animations?.length) {
        mixer.clipAction(animations[0]).play();
        animate(true);
      }
      let previous = 0,
        running = false;
      function tick(time: number) {
        if (!running || disposed) return;
        mixer.update(Math.min((time - previous) / 1000, 0.1));
        previous = time;
        tracked?.();
        draw();
        frame = requestAnimationFrame(tick);
      }
      controls.current = (mode) => {
        if (mode === "reset") orbit?.reset();
        if (mode === "in" || mode === "out") {
          camera.position
            .sub(orbit!.target)
            .multiplyScalar(mode === "in" ? 0.8 : 1.25)
            .add(orbit!.target);
          orbit?.update();
        }
        if (mode === "wire" || mode === "solid")
          model.traverse((o) => {
            if (o instanceof Mesh)
              for (const m of [o.material].flat())
                m.wireframe = mode === "wire";
          });
        if (mode === "play") {
          running = !running;
          play(running);
          if (running) {
            previous = performance.now();
            frame = requestAnimationFrame(tick);
          } else cancelAnimationFrame(frame);
        }
        draw();
      };
      setInfo(Math.round(tris).toLocaleString() + " triangles");
    }
    start().catch((e) => {
      if (!disposed)
        fail(
          /^(Use a|Models over|3D requires|This is an LFS|No visible)/.test(
            e.message,
          )
            ? e.message
            : "Cannot load this model. Try an uncompressed, self-contained GLB.",
        );
    });
    return () => {
      disposed = true;
      reveal.current = () => {};
      scene.traverse((o) => {
        if (o instanceof Box3Helper) o.dispose();
      });
      cancelAnimationFrame(frame);
      resize?.disconnect();
      orbit?.dispose();
      dispose(scene);
      renderer?.dispose();
      renderer?.forceContextLoss();
      renderer?.domElement.remove();
    };
  }, [item, build]);
  return error ? (
    <p role="status">{error}</p>
  ) : (
    <div className="modelview">
      <div ref={host} className="viewport" />
      {unavailable && (
        <p role="status">
          This note belongs to a different model version. Open the original to
          find the object.
        </p>
      )}
      <div className="row modeltools">
        <small className="selectedObject" title={info}>
          {caption || info}
        </small>
        <div className="grow" />
        {animated && (
          <button
            title="Toggle animation"
            onClick={() => controls.current("play")}
          >
            {playing ? <Pause /> : <Play />}
          </button>
        )}
        <button
          aria-pressed={wire}
          title="Wireframe"
          onClick={() => {
            controls.current(wire ? "solid" : "wire");
            setWire(!wire);
          }}
        >
          <Box />
        </button>
        <button title="Zoom out" onClick={() => controls.current("out")}>
          <Minus />
        </button>
        <button title="Zoom in" onClick={() => controls.current("in")}>
          <Plus />
        </button>
        <button title="Reset view" onClick={() => controls.current("reset")}>
          <RotateCcw />
        </button>
      </div>
    </div>
  );
}

let tileRenderer: WebGLRenderer | undefined,
  idleTimer = 0,
  queue = Promise.resolve();
const thumbnails = new Map<string, string>();
export function ModelTile({ item }: { item: Attachment }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [src, S] = useState(thumbnails.get(item.url));
  useEffect(() => {
    if (
      src ||
      !/\.(glb|gltf|obj|stl)$/i.test(item.name) ||
      (item.file?.size || 0) > 8000000
    )
      return;
    let visible = false;
    const obs = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (!visible) return;
      queue = queue
        .then(async () => {
          if (!visible) return;
          const cached = thumbnails.get(item.url);
          if (cached) {
            S(cached);
            return;
          }
          const { model: scene } = await loadModel(item, 8000000);
          try {
            if (!visible) return;
            const box = new Box3().setFromObject(scene),
              size = box.getSize(new Vector3()).length();
            if (!size || !Number.isFinite(size)) return;
            scene.position.sub(box.getCenter(new Vector3()));
            const camera = new PerspectiveCamera(
              35,
              1.5,
              size / 100,
              size * 10,
            );
            camera.position.set(0.84, 0.72, 1.1).multiplyScalar(size);
            camera.lookAt(0, 0, 0);
            const world = new Scene(),
              light = new DirectionalLight(0xfff4dd, 2.4);
            light.position.set(4, 7, 5);
            world.add(scene, light, new HemisphereLight(0xffffff, 0x92867c, 2));
            const renderer = (tileRenderer ??= new WebGLRenderer({
              antialias: true,
              alpha: true,
            }));
            clearTimeout(idleTimer);
            idleTimer = window.setTimeout(() => {
              renderer.dispose();
              renderer.forceContextLoss();
              tileRenderer = undefined;
            }, 4000);
            renderer.setSize(300, 200);
            renderer.render(world, camera);
            const url = renderer.domElement.toDataURL();
            if (thumbnails.size >= 120)
              thumbnails.delete(thumbnails.keys().next().value!);
            thumbnails.set(item.url, url);
            S(url);
          } finally {
            dispose(scene);
          }
        })
        .catch(() => {});
    });
    obs.observe(ref.current!);
    return () => {
      visible = false;
      obs.disconnect();
    };
  }, [item.url, src]);
  return (
    <span className="modelThumb" ref={ref}>
      {src ? <img draggable={false} alt="" src={src} /> : <Box />}
    </span>
  );
}
