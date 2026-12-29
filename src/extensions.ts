import { kind, type Attachment } from "./media";
// Entities are asset IDs. Extensions supply independent component systems.
type Components = {
  asset: Attachment;
  category: string;
  search: string;
  focus: string;
};
type Entity = Partial<Components>;
type Extension = {
  id: string;
  label: string;
  description: string;
  apply: (entity: Entity) => void;
};
export const extensions: Extension[] = [
  {
    id: "context",
    label: "Asset workflows",
    description: "Use a selected asset as workflow context.",
    apply: (e) => {
      if (e.asset) e.focus = e.asset.source ?? e.asset.name;
    },
  },
  {
    id: "models",
    label: "3D assets",
    description: "Include Blender sources, GLB, glTF, OBJ and STL in Assets.",
    apply: (e) => {
      if (e.asset && kind(e.asset) === "Model") e.category = "Model";
    },
  },
  {
    id: "av",
    label: "Recordings",
    description: "Include game video and audio in Assets.",
    apply: (e) => {
      if (e.asset && ["Audio", "Video"].includes(kind(e.asset)))
        e.category = kind(e.asset);
    },
  },
  {
    id: "images",
    label: "Screenshots",
    description: "Include image references in Assets.",
    apply: (e) => {
      if (e.asset && kind(e.asset) === "Image") e.category = "Image";
    },
  },
];
export function indexAssets(files: Attachment[], disabled: string[]) {
  const world = new Map<number, Entity>();
  files.forEach((asset, id) =>
    world.set(id, {
      asset,
      search: (asset.name + " " + (asset.source ?? "")).toLowerCase(),
    }),
  );
  for (const system of extensions)
    if (!disabled.includes(system.id)) world.forEach(system.apply);
  return Array.from(world.values()).filter((e) => e.category);
}
