import { BoxGeometry, CylinderGeometry } from "three";

export function servingCounter(inline = false) {
  const chunks = [];
  const gltf = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [
      {
        name: "Service station",
        rotation: [0, Math.sin(0.303), 0, Math.cos(0.303)],
        children: [],
      },
    ],
    meshes: [],
    materials: [],
    buffers: [],
    bufferViews: [],
    accessors: [],
  };
  let length = 0;
  function attribute(array, type, min, max) {
    const data = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
    const pad = Buffer.alloc((4 - (data.length % 4)) % 4);
    chunks.push(data, pad);
    const view =
      gltf.bufferViews.push({
        buffer: 0,
        byteOffset: length,
        byteLength: data.length,
      }) - 1;
    length += data.length + pad.length;
    return (
      gltf.accessors.push({
        bufferView: view,
        componentType: array instanceof Float32Array ? 5126 : 5123,
        count: array.length / (type === "VEC3" ? 3 : 1),
        type,
        min,
        max,
      }) - 1
    );
  }
  function shape(geometry, color) {
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    const position = attribute(
      geometry.attributes.position.array,
      "VEC3",
      box.min.toArray(),
      box.max.toArray(),
    );
    const normal = attribute(geometry.attributes.normal.array, "VEC3");
    const indices = attribute(geometry.index.array, "SCALAR");
    const material =
      gltf.materials.push({
        pbrMetallicRoughness: {
          baseColorFactor: [...color, 1],
          metallicFactor: 0,
          roughnessFactor: 0.8,
        },
      }) - 1;
    const mesh =
      gltf.meshes.push({
        primitives: [
          {
            attributes: { POSITION: position, NORMAL: normal },
            indices,
            material,
          },
        ],
      }) - 1;
    return (name, x, y, z) =>
      gltf.nodes[0].children.push(
        gltf.nodes.push({ name, mesh, translation: [x, y, z] }) - 1,
      );
  }
  shape(new BoxGeometry(5, 0.3, 2), [0.47, 0.24, 0.13])(
    "Countertop",
    0,
    -0.7,
    0,
  );
  shape(new BoxGeometry(4.7, 0.58, 1.72), [0.15, 0.28, 0.22])(
    "Cabinet",
    0,
    -1.14,
    0,
  );
  const cup = shape(new CylinderGeometry(0.39, 0.32, 1, 16), [0.96, 0.29, 0.1]);
  const lid = shape(
    new CylinderGeometry(0.4, 0.42, 0.13, 16),
    [0.98, 0.83, 0.62],
  );
  const straw = shape(
    new CylinderGeometry(0.045, 0.045, 0.58, 8),
    [0.27, 0.55, 0.44],
  );
  for (const x of [0, 1.3]) {
    cup("Cup", x, -0.05, 0);
    lid("Lid", x, 0.51, 0);
    straw("Straw", x, 0.86, 0);
  }
  const plate = shape(
    new CylinderGeometry(0.59, 0.53, 0.105, 18),
    [0.9, 0.85, 0.66],
  );
  for (let i = 0; i < 4; i++) plate("Plate", -1.42, -0.49 + i * 0.122, 0);
  const data = Buffer.concat(chunks);
  gltf.buffers.push({ byteLength: data.length });
  if (inline) {
    gltf.buffers[0].uri =
      "data:application/octet-stream;base64," + data.toString("base64");
    return {
      name: "counter.gltf",
      mimeType: "model/gltf+json",
      buffer: Buffer.from(JSON.stringify(gltf)),
    };
  }
  const json = JSON.stringify(gltf);
  const text = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4, " "));
  const header = Buffer.alloc(20);
  header.write("glTF");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + text.length + data.length, 8);
  header.writeUInt32LE(text.length, 12);
  header.write("JSON", 16);
  const bin = Buffer.alloc(8);
  bin.writeUInt32LE(data.length);
  bin.write("BIN", 4);
  return {
    name: "counter.glb",
    mimeType: "model/gltf-binary",
    buffer: Buffer.concat([header, text, bin, data]),
  };
}
