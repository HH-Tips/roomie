import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  File,
  FileArchive,
  FileAudio,
  FileCode2,
  FileCog,
  FileImage,
  FileJson2,
  FileSpreadsheet,
  FileTerminal,
  FileText,
  FileVideo,
  Maximize2,
  X,
} from "lucide-react";
import { classifyAttachment, formatAttachmentSize } from "@/lib/attachments";
import { formatMessage, useI18n } from "@/lib/i18n";
import type { MessageAttachment } from "@/types";

interface AttachmentFileIconProps {
  name: string;
  kind?: string;
  mimeType?: string;
  size?: number;
  className?: string;
}

export function AttachmentFileIcon({
  name,
  kind,
  mimeType,
  size = 15,
  className,
}: AttachmentFileIconProps) {
  const { category } = classifyAttachment({ name, kind, mimeType });
  switch (category) {
    case "image":
      return <FileImage size={size} className={className} aria-hidden="true" />;
    case "pdf":
    case "document":
      return <FileText size={size} className={className} aria-hidden="true" />;
    case "code":
      return <FileCode2 size={size} className={className} aria-hidden="true" />;
    case "shell":
      return <FileTerminal size={size} className={className} aria-hidden="true" />;
    case "json":
      return <FileJson2 size={size} className={className} aria-hidden="true" />;
    case "config":
      return <FileCog size={size} className={className} aria-hidden="true" />;
    case "spreadsheet":
      return <FileSpreadsheet size={size} className={className} aria-hidden="true" />;
    case "archive":
      return <FileArchive size={size} className={className} aria-hidden="true" />;
    case "audio":
      return <FileAudio size={size} className={className} aria-hidden="true" />;
    case "video":
      return <FileVideo size={size} className={className} aria-hidden="true" />;
    default:
      return <File size={size} className={className} aria-hidden="true" />;
  }
}

interface MessageAttachmentsProps {
  attachments: MessageAttachment[];
}

export function MessageAttachments({ attachments }: MessageAttachmentsProps) {
  const { t } = useI18n();
  const [lightboxItem, setLightboxItem] = useState<MessageAttachment | null>(null);
  const [failedPreviewIds, setFailedPreviewIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!lightboxItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setLightboxItem(null);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [lightboxItem]);

  if (attachments.length === 0) return null;

  return (
    <>
      <div className="msg-attachments" aria-label={t.message.attachmentsAriaLabel}>
        {attachments.map((att) => {
          const hasValidPreview =
            Boolean(att.previewDataUrl) && !failedPreviewIds[att.id];

          if (hasValidPreview && att.previewDataUrl) {
            return (
              <button
                key={att.id}
                type="button"
                className="msg-attachment-image"
                onClick={() => setLightboxItem(att)}
                aria-label={formatMessage(t.message.openImagePreviewAriaLabel, {
                  name: att.name,
                })}
                title={att.relativePath ?? att.name}
              >
                <img
                  src={att.previewDataUrl}
                  alt={att.name}
                  className="msg-attachment-thumb"
                  loading="lazy"
                  onError={() =>
                    setFailedPreviewIds((prev) => ({ ...prev, [att.id]: true }))
                  }
                />
                <span className="msg-attachment-image-zoom" aria-hidden="true">
                  <Maximize2 size={12} />
                </span>
                <span className="msg-attachment-image-caption">{att.name}</span>
              </button>
            );
          }

          const { category, extLabel } = classifyAttachment(att);
          const sizeLabel = formatAttachmentSize(att.sizeBytes);
          const relDir =
            att.relativePath && att.relativePath.includes("/")
              ? att.relativePath.slice(0, att.relativePath.lastIndexOf("/"))
              : null;
          const subLabel = [extLabel, sizeLabel ?? relDir]
            .filter(Boolean)
            .join(" · ");

          return (
            <div
              key={att.id}
              className="msg-attachment-file"
              title={att.relativePath ?? att.name}
            >
              <span
                className={`msg-attachment-icon-box is-${category}`}
                aria-hidden="true"
              >
                <AttachmentFileIcon
                  name={att.name}
                  kind={att.kind}
                  mimeType={att.mimeType}
                  size={15}
                />
              </span>
              <span className="msg-attachment-meta">
                <span className="msg-attachment-name">{att.name}</span>
                <span className="msg-attachment-sub">{subLabel}</span>
              </span>
            </div>
          );
        })}
      </div>

      {lightboxItem &&
        lightboxItem.previewDataUrl &&
        createPortal(
          <div
            className="modal-backdrop image-lightbox-backdrop"
            data-roomie-modal-open="true"
            role="presentation"
            onClick={() => setLightboxItem(null)}
          >
            <div
              className="image-lightbox-card"
              role="dialog"
              aria-modal="true"
              aria-label={lightboxItem.name}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className="image-lightbox-close"
                aria-label={t.message.closeImagePreviewAriaLabel}
                onClick={() => setLightboxItem(null)}
              >
                <X size={15} aria-hidden="true" />
              </button>
              <img
                src={lightboxItem.previewDataUrl}
                alt={lightboxItem.name}
                className="image-lightbox-img"
              />
              <div className="image-lightbox-footer">
                <span className="image-lightbox-name">{lightboxItem.name}</span>
                {formatAttachmentSize(lightboxItem.sizeBytes) && (
                  <span className="mono-muted">
                    {formatAttachmentSize(lightboxItem.sizeBytes)}
                  </span>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
