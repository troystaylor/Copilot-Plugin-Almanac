import { useEffect, useMemo, useState } from "react";
import { Body1, Button, Caption1, Link, Tree, TreeItem, TreeItemLayout } from "@fluentui/react-components";
import {
  ArrowDownload20Regular,
  Code20Regular,
  Copy20Regular,
  Document20Regular,
  Eye20Regular,
  Folder20Regular,
  FolderOpen20Regular,
  Image20Regular,
} from "@fluentui/react-icons";
import { Markdown } from "./Markdown";
import type { ScaffoldFile } from "./scaffold";

interface Node {
  name: string;
  path: string;
  file?: ScaffoldFile;
  children: Map<string, Node>;
}

function buildTree(files: ScaffoldFile[]): Node {
  const root: Node = { name: "", path: "", children: new Map() };
  for (const file of files) {
    let node = root;
    const parts = file.path.split("/");
    parts.forEach((part, i) => {
      const path = parts.slice(0, i + 1).join("/");
      if (!node.children.has(part)) node.children.set(part, { name: part, path, children: new Map() });
      node = node.children.get(part)!;
      if (i === parts.length - 1) node.file = file;
    });
  }
  return root;
}

const sortNodes = (nodes: Node[]) =>
  [...nodes].sort((a, b) => Number(!!a.file) - Number(!!b.file) || a.name.localeCompare(b.name));

function formatSize(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

interface Props {
  files: ScaffoldFile[];
  rootName: string;
  onDownload: () => void;
}

export function FileBrowser({ files, rootName, onDownload }: Props) {
  const tree = useMemo(() => buildTree(files), [files]);
  const [selected, setSelected] = useState(files.find((f) => f.path === "README.md") ?? files[0]);
  const [open, setOpen] = useState<Set<string>>(new Set(["appPackage", "env"]));
  const [copied, setCopied] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  const isDoc = selected?.path === "README.md" || selected?.path === "NOTICE.md";
  const isImage = !!selected?.bytes && !!selected.mime?.startsWith("image/");

  const imageUrl = useMemo(
    () =>
      selected?.bytes && selected.mime?.startsWith("image/")
        ? URL.createObjectURL(new Blob([selected.bytes.buffer as ArrayBuffer], { type: selected.mime }))
        : null,
    [selected],
  );
  useEffect(() => () => { if (imageUrl) URL.revokeObjectURL(imageUrl); }, [imageUrl]);

  const copy = async () => {
    if (!selected?.text) return;
    await navigator.clipboard.writeText(selected.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const downloadFile = () => {
    if (!selected) return;
    const part = selected.bytes ? (selected.bytes.buffer as ArrayBuffer) : (selected.text ?? "");
    const url = URL.createObjectURL(
      new Blob([part], { type: selected.bytes ? (selected.mime ?? "application/octet-stream") : "text/plain;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = selected.path.split("/").pop() ?? selected.path;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderNodes = (nodes: Node[]): React.ReactNode =>
    sortNodes(nodes).map((n) =>
      n.file ? (
        <TreeItem key={n.path} itemType="leaf" value={n.path} onClick={() => setSelected(n.file!)}>
          <TreeItemLayout
            iconBefore={n.file.mime?.startsWith("image/") ? <Image20Regular /> : <Document20Regular />}
            className={n.file === selected ? "tree-active" : undefined}
          >
            {n.name}
          </TreeItemLayout>
        </TreeItem>
      ) : (
        <TreeItem key={n.path} itemType="branch" value={n.path}>
          <TreeItemLayout iconBefore={open.has(n.path) ? <FolderOpen20Regular /> : <Folder20Regular />}>
            {n.name}
          </TreeItemLayout>
          <Tree>{renderNodes([...n.children.values()])}</Tree>
        </TreeItem>
      ),
    );

  return (
    <section className="repo" aria-label="Project files">
      <div className="repo-bar">
        <Body1>
          <strong>{rootName}</strong> · {files.length} files
        </Body1>
        <Button appearance="primary" icon={<ArrowDownload20Regular />} onClick={onDownload}>
          Download .zip
        </Button>
      </div>
      <div className="repo-body">
        <div className="tree-pane">
          <Tree
            aria-label="Project files"
            size="small"
            openItems={open}
            onOpenChange={(_, data) => setOpen(new Set([...data.openItems].map(String)))}
          >
            {renderNodes([...tree.children.values()])}
          </Tree>
        </div>
        <div className="preview">
          {selected && (
            <>
              <div className="preview-head">
                <Body1>{selected.path}</Body1>
                <span className="actions">
                  <Caption1>
                    {formatSize(selected.bytes?.length ?? new TextEncoder().encode(selected.text ?? "").length)}
                  </Caption1>
                  {selected.origin && (
                    <Link href={selected.origin} target="_blank" rel="noopener noreferrer" className="source-link">
                      Source
                    </Link>
                  )}
                  {isDoc && (
                    <Button
                      size="small"
                      appearance="subtle"
                      icon={showRaw ? <Eye20Regular /> : <Code20Regular />}
                      onClick={() => setShowRaw(!showRaw)}
                    >
                      {showRaw ? "Preview" : "Raw"}
                    </Button>
                  )}
                  {selected.text !== undefined && (
                    <Button size="small" appearance="subtle" icon={<Copy20Regular />} onClick={copy}>
                      {copied ? "Copied" : "Copy"}
                    </Button>
                  )}
                  <Button size="small" appearance="subtle" icon={<ArrowDownload20Regular />} onClick={downloadFile}>
                    Download
                  </Button>
                </span>
              </div>
              {isImage && imageUrl ? (
                <div className="image-preview">
                  <img src={imageUrl} alt={selected.path} />
                </div>
              ) : selected.bytes ? (
                <div className="binary-note">
                  <Body1>This is a binary file and can't be previewed. Use Download to save it.</Body1>
                </div>
              ) : isDoc && !showRaw ? (
                <div className="doc" tabIndex={0} role="region" aria-label="File preview">
                  <Markdown source={selected.text ?? ""} />
                </div>
              ) : (
                <pre>
                  <code>{selected.text}</code>
                </pre>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
