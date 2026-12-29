import { localFile } from "../src/files";
export async function screenshot(slot) {
  const canvas = document.createElement("canvas");
  canvas.width = 820;
  canvas.height = 440;
  const c = canvas.getContext("2d");
  function box(x, y, w, h, color, r = 0) {
    c.fillStyle = color;
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fill();
  }
  function text(content, x, y, style = "20px sans-serif", color = "#2c3a36") {
    c.fillStyle = color;
    c.font = style;
    c.fillText(content, x, y);
  }
  box(0, 0, 820, 440, "#f7f6f0");
  box(0, 0, 820, 66, "#23473f");
  text("Field notes", 34, 43, "bold 25px sans-serif", "#fffbec");
  text("Observations    /    June", 530, 42, "20px sans-serif", "#cbe4d7");
  text("Shoreline survey", 38, 132, "bold 38px sans-serif");
  const rows = [
    ["North inlet", "18 records"],
    ["East cove", "9 records"],
    ["Mill pond", "12 records"],
  ];
  rows.forEach(([name, count], i) => {
    const y = 188 + 80 * i;
    box(40, y, slot === 2 ? 410 : 738, 2, "#d6dbce");
    text(name, 44, y + 48, "bold 24px sans-serif");
    text(count, 295, y + 48);
    if (slot === 1) {
      box(571, y + 18, 200, 45, "#e1e9db", 7);
      text("Export CSV", 613, y + 48, "bold 20px sans-serif", "#23473f");
    }
  });
  if (slot === 2) {
    box(483, 187, 300, 224, "#e4e9dd", 12);
    text("Export records", 506, 233, "bold 25px sans-serif");
    text("All 39 records as CSV", 506, 277);
    box(506, 322, 251, 59, "#23473f", 7);
    text("Download", 569, 359, "bold 22px sans-serif", "#fffbec");
  } else if (!slot) text("More", 710, 131);
  const file = new File(
    [await new Promise((ok) => canvas.toBlob(ok))],
    slot ? "concept-" + slot + ".png" : "survey.png",
    { type: "image/png" },
  );
  return localFile(file);
}
