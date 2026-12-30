import { useState } from "react";
import { Maximize2, ImageOff } from "lucide-react";
import {
  type Attachment,
  kind,
  draggableFile,
  Gallery,
  FeedbackPin,
  point,
  useFeedback,
  Destination,
} from "./media";
import { usePreview } from "./media-version";
import type { Message } from "./state";
import { Chips } from "./ui";
import { AttachIcon } from "./chat-actions";

const visual = (a: Attachment) => !a.folder && kind(a) !== "File";

export function chatGallery(messages: Message[], thread: string) {
  const items = new Map<string, Attachment>();
  for (const m of messages) {
    if (m.thread !== thread || m.parent) continue;
    for (const a of m.attachments) if (visual(a) && a.url) items.set(a.url, a);
  }
  return [...items.values()];
}
type Actions = {
  open: (a: Attachment) => void;
  attach: (a: Attachment) => void;
};
function ImageTile({ item, open, attach }: { item: Attachment } & Actions) {
  const { mark, pick, form } = useFeedback(item, attach);
  const image = usePreview(item);
  const [failed, setFailed] = useState("");
  return (
    <figure className="chatImage">
      <div className="imageStage">
        {image &&
          (image.url === failed ? (
            <>
              <ImageOff />
              Preview unavailable
            </>
          ) : (
            <div className="pinImage">
              <img
                {...draggableFile(item)}
                alt={item.name}
                title="Click a spot to comment"
                loading="lazy"
                src={image.url}
                onError={() => setFailed(image.url)}
                onClick={(e) => pick(point(e))}
              />
              <FeedbackPin mark={mark} />
            </div>
          ))}
        <button
          className="expandIcon"
          title={"Expand " + item.name}
          onClick={() => open(item)}
        >
          <Maximize2 />
        </button>
      </div>
      {form}
      <figcaption className="row">
        <button
          className="imageName"
          title={item.source || item.name}
          onClick={() => open(item)}
        >
          <span>{item.name}</span>
        </button>
        <span className="row routePair">
          <button title="Attach to next message" onClick={() => attach(item)}>
            <AttachIcon />
          </button>
          <Destination item={item} />
        </span>
      </figcaption>
    </figure>
  );
}
export function ChatMedia({
  message,
  open,
  attach,
}: { message: Message } & Actions) {
  const files = message.attachments.filter(visual);
  const images = files.filter((a) => kind(a) === "Image" && !a.mark);
  const players = files.filter((a) => kind(a) !== "Image" || a.mark);
  const other = message.attachments.filter(
    (a) => kind(a) === "File" || a.folder,
  );
  return (
    <>
      {images.length > 0 && (
        <div className="chatImages" data-count={images.length}>
          {images.map((item, i) => (
            <ImageTile
              key={item.url + i}
              item={item}
              open={open}
              attach={attach}
            />
          ))}
        </div>
      )}
      {players.length > 0 && (
        <Gallery items={players} open={open} attach={attach} />
      )}
      <Chips items={other} show={open} />
    </>
  );
}
