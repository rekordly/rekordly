"use client";

import { Copy, DownloadSimple, FilePdf, Image, LinkSimple, ShareNetwork } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useRef, useState } from "react";

import { Alert } from "./alert";
import { AppButton } from "./app-button";
import { AppInput } from "./app-input";
import { AppTextarea } from "./app-textarea";
import { SideSheet } from "./side-sheet";
import { type FileShareFormat, type ShareDocument } from "@/lib/document-export";

type Format = FileShareFormat | "link";
type Prepared = { format: Format; file?: File; url?: string };

const formats = [
  { key: "pdf", label: "PDF", icon: FilePdf },
  { key: "image", label: "Image", icon: Image },
  { key: "link", label: "Link", icon: LinkSimple },
] as const;

export function DocumentShareSheet({
  title,
  message = "",
  loadDocument,
  createLink,
  requireAttachment = false,
  onClose,
}: {
  title: string;
  message?: string;
  loadDocument: () => ShareDocument | Promise<ShareDocument>;
  createLink?: () => Promise<string>;
  requireAttachment?: boolean;
  onClose: () => void;
}) {
  const [format, setFormat] = useState<Format>("pdf");
  const [caption, setCaption] = useState(message);
  const [includeLink, setIncludeLink] = useState(false);
  const [prepared, setPrepared] = useState<Prepared>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const preparing = useRef(false);
  const createdUrl = useRef<string>(undefined);

  async function prepare() {
    if (preparing.current) return;
    preparing.current = true;
    setBusy(true);
    setError("");
    try {
      let file: File | undefined;
      if (format !== "link") {
        const { exportShareDocument } = await import("@/lib/document-export");
        file = await exportShareDocument(await loadDocument(), format);
      }
      let url: string | undefined;
      if ((format === "link" || includeLink) && createLink) {
        createdUrl.current ??= new URL(await createLink(), window.location.origin).href;
        url = createdUrl.current;
      }
      setPrepared({ format, file, url });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not prepare the document.");
    } finally {
      preparing.current = false;
      setBusy(false);
    }
  }

  const text = [caption.trim(), prepared?.url].filter(Boolean).join("\n");
  const shareData: ShareData = prepared?.file
    ? { title, files: [prepared.file], ...(text ? { text } : {}) }
    : { title, ...(caption.trim() ? { text: caption.trim() } : {}), url: prepared?.url };
  const canShare = Boolean(prepared && typeof navigator !== "undefined" && typeof navigator.share === "function"
    && (navigator.canShare?.(shareData) ?? !prepared.file));

  async function share() {
    setError("");
    try {
      await navigator.share(shareData);
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setError(prepared?.file ? "Sharing isn’t available here. Download the file and attach it in your messaging app." : "Sharing isn’t available here. Copy the link and message instead.");
    }
  }

  function download() {
    if (!prepared?.file) return;
    const url = URL.createObjectURL(prepared.file);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = prepared.file.name;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Copied");
    } catch {
      setError("Could not copy automatically. Select and copy the message or link.");
    }
  }

  return (
    <SideSheet
      isOpen
      title={title}
      onClose={() => { if (!preparing.current) onClose(); }}
      footer={<>
        <AppButton label="Close" variant="ghost" isDisabled={busy} onPress={onClose} />
        {!prepared ? <AppButton label={format === "link" ? "Create link" : "Prepare file"} isLoading={busy} onPress={() => void prepare()} />
          : canShare ? <AppButton label="Share" startContent={<ShareNetwork />} onPress={() => void share()} />
          : prepared.file ? <AppButton label="Download" startContent={<DownloadSimple />} onPress={download} />
          : <AppButton label="Copy link and message" startContent={<Copy />} onPress={() => void copy()} />}
      </>}
    >
      <div className="space-y-4">
        <fieldset disabled={busy}>
          <legend className="mb-2 text-sm font-semibold">Format</legend>
          <div className="flex flex-wrap gap-2">
            {formats.filter(({ key }) => key !== "link" || (createLink && !requireAttachment)).map(({ key, label, icon: Icon }) => (
              <AppButton key={key} label={label} variant={format === key ? "primary" : "secondary"} aria-pressed={format === key} startContent={<Icon />}
                onPress={() => { setFormat(key); setPrepared(undefined); setError(""); }} />
            ))}
          </div>
        </fieldset>
        <AppTextarea label="Message (optional)" value={caption} onChange={(event) => setCaption(event.target.value)} rows={2} maxLength={500} />
        {createLink && format !== "link" ? (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={includeLink} disabled={busy} onChange={(event) => { setIncludeLink(event.target.checked); setPrepared(undefined); setError(""); }} />
            Include a public link
          </label>
        ) : null}
        {prepared?.url ? <AppInput label="Public link" value={prepared.url} readOnly /> : null}
        {prepared?.file ? <p className="break-all text-sm text-muted">{prepared.file.name}</p> : null}
        {prepared ? <div className="flex flex-wrap gap-2">
          {prepared.file && canShare ? <AppButton label="Download" variant="secondary" startContent={<DownloadSimple />} onPress={download} /> : null}
          {text && (prepared.file || canShare) ? <AppButton label={prepared.url ? "Copy link and message" : "Copy message"} variant="secondary" startContent={<Copy />} onPress={() => void copy()} /> : null}
        </div> : null}
        {error ? <Alert status="error" description={error} /> : null}
      </div>
    </SideSheet>
  );
}
