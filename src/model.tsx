import { useEffect, useRef, useState } from "react";
import {
  AnimationMixer,
  Raycaster,
  Vector2,
  BoxHelper,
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

  return { model, animations: gltf?.animations };
}
export function Model({
  item,
  pick,
  build,
}: {
  pick?: (part: string) => void;
} & (
  { item: Attachment; build?: never } | { item?: never; build: () => Object3D }
)) {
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
      const { model, animations } = build
        ? { model: build(), animations: undefined }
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
      let helper: BoxHelper | undefined;
      function highlight(o: Mesh) {
        if (helper) {
          scene.remove(helper);
          helper.geometry.dispose();
          helper.material.dispose();
        }
        helper = new BoxHelper(o, 0x80ffbe);
        scene.add(helper);
        draw();
      }
      const prior = meshes.find((o) => label(o) === item?.mark?.part);
      if (prior) highlight(prior);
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
        const hit = ray.intersectObjects(meshes, false)[0]?.object;
        if (hit instanceof Mesh) {
          highlight(hit);
          picked.current(label(hit));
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
      cancelAnimationFrame(frame);
      resize?.disconnect();
      orbit?.dispose();
      dispose(scene);
      renderer?.dispose();
      renderer?.domElement.remove();
    };
  }, [item, build]);
  return error ? (
    <p role="status">{error}</p>
  ) : (
    <div className="modelview">
      <div ref={host} className="viewport" />
      <div className="row modeltools">
        <small>{info}</small>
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
