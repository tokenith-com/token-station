import { RequiredMark, Alert, Button, Input, InputShell, ModalFrame, FilterBar, Select } from "@/components/ui";
import { Download, Upload, X } from "lucide-react";
import { type Dispatch, type FormEvent, type SetStateAction, useId, useRef } from "react";
import { useModalFocus } from "../shared/modal-focus";
import { tx } from "../i18n/runtime";
import { PluginPermissionDiffPreview, type PluginPermissionDiffPreviewDraft } from "./plugin-permission-diff-preview";

export type PluginInstallDraft = {
  source: "url" | "upload";
  downloadURL: string;
  checksumSHA256: string;
  packageFile: File | null;
  replace: boolean;
  enable: boolean;
  busy: boolean;
  error: string;
  result: string;
};

export function PluginInstallDialog({
  draft,
  permissionPreviewDraft,
  onClose,
  onInstall,
  onPermissionPreview,
  setDraft,
}: {
  draft: PluginInstallDraft;
  permissionPreviewDraft: PluginPermissionDiffPreviewDraft;
  onClose: () => void;
  onInstall: (event: FormEvent<HTMLFormElement>) => void;
  onPermissionPreview: () => void;
  setDraft: Dispatch<SetStateAction<PluginInstallDraft>>;
}) {
  const focus = useModalFocus<HTMLFormElement>(() => { if (!draft.busy) onClose(); });
  const titleId = useId();
  const checksumHelpId = useId();
  const fileNameId = useId();
  const packageInputRef = useRef<HTMLInputElement | null>(null);
  const canPreview = draft.source === "url" && Boolean(draft.downloadURL.trim()) && /^[0-9a-f]{64}$/i.test(draft.checksumSHA256.trim());

  function selectSource(source: PluginInstallDraft["source"]) {
    if (source === draft.source) return;
    setDraft(current => ({ ...current, source, error: "", result: "" }));
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <ModalFrame as="form" aria-labelledby={titleId} className="modal plugin-install-modal" onSubmit={onInstall} {...focus}>
        <div className="modal-header">
          <h2 id={titleId}>{tx("安装插件包")}</h2>
          <Button variant="ghost" aria-label={tx("关闭")} disabled={draft.busy} onClick={onClose} type="button">
            <X size={18} aria-hidden="true" />
          </Button>
        </div>
        <div className="modal-scroll-body plugin-install-runner">
          <FilterBar>
            <Select aria-label={tx("安装方式")} value={draft.source} disabled={draft.busy}
              onChange={event => selectSource(event.target.value === "url" ? "url" : "upload")}>
              <option value="upload">{tx("上传 ZIP")}</option>
              <option value="url">{tx("URL 安装")}</option>
            </Select>
          </FilterBar>
          {draft.source === "url" ? (
            <label className="plugin-action-field" key="plugin-install-url-source">
              <span>{tx("下载 URL")}<RequiredMark /></span>
              <Input
                onChange={event => {
                  const downloadURL = event.currentTarget.value;
                  setDraft(current => ({ ...current, downloadURL }));
                }}
                placeholder="https://plugins.example/plugin.zip"
                required
                type="url"
                value={draft.downloadURL}
              />
            </label>
          ) : (
            <div className="plugin-action-field" key="plugin-install-upload-source">
              <span>{tx("插件 ZIP 包")}<RequiredMark /></span>
              <InputShell className="plugin-install-upload-row">
                <input
                  accept=".zip,application/zip,application/x-zip-compressed"
                  aria-label={tx("插件 ZIP 包")}
                  className="sr-only"
                  onChange={event => {
                    const packageFile = event.currentTarget.files?.[0] ?? null;
                    setDraft(current => ({ ...current, packageFile, error: "" }));
                  }}
                  ref={packageInputRef}
                  required={!draft.packageFile}
                  tabIndex={-1}
                  type="file"
                />
                <Button variant="secondary" aria-describedby={fileNameId} onClick={() => packageInputRef.current?.click()} type="button">
                  <Upload size={14} />
                  {tx("选择 ZIP")}
                </Button>
                <span className="plugin-install-file-name" id={fileNameId} title={draft.packageFile?.name}>
                  {draft.packageFile?.name ?? tx("未选择文件")}
                </span>
              </InputShell>
            </div>
          )}
          <label className="plugin-action-field">
            <span>{tx("SHA-256 校验")}{draft.source === "url" && <RequiredMark />}</span>
            <Input
              onChange={event => {
                const checksumSHA256 = event.currentTarget.value;
                setDraft(current => ({ ...current, checksumSHA256 }));
              }}
              aria-describedby={checksumHelpId}
              autoComplete="off"
              pattern="[0-9A-Fa-f]{64}"
              placeholder={tx("64 位十六进制字符（0–9、a–f）")}
              required={draft.source === "url"}
              value={draft.checksumSHA256}
            />
          </label>
          <small className="plugin-install-help" id={checksumHelpId}>{tx("使用发布方提供的 SHA-256 校验值，验证插件包的完整性。")}</small>
          <div className="plugin-install-options">
            <label>
              <input checked={draft.replace} onChange={event => {
                const replace = event.currentTarget.checked;
                setDraft(current => ({ ...current, replace }));
              }} type="checkbox" />
              <span>{tx("允许替换")}</span>
            </label>
            <label>
              <input checked={draft.enable} onChange={event => {
                const enable = event.currentTarget.checked;
                setDraft(current => ({ ...current, enable }));
              }} type="checkbox" />
              <span>{tx("安装后启用")}</span>
            </label>
          </div>
          {(permissionPreviewDraft.preview || permissionPreviewDraft.error) && (
            <PluginPermissionDiffPreview draft={permissionPreviewDraft} onPreview={onPermissionPreview} showAction={false} />
          )}
          {draft.error && <Alert compact>{draft.error}</Alert>}
          {draft.result && <Alert compact variant="success">{draft.result}</Alert>}
        </div>
        <div className="modal-actions">
          <Button variant="secondary" disabled={draft.busy || permissionPreviewDraft.busy || !canPreview}
            onClick={onPermissionPreview} type="button">
            {tx(permissionPreviewDraft.busy ? "预览中" : "预览权限")}
          </Button>
          <Button variant="primary" disabled={draft.busy} type="submit">
            <Download size={14} />
            {tx(draft.busy ? "安装中" : "安装插件")}
          </Button>
        </div>
      </ModalFrame>
    </div>
  );
}

export function emptyInstallDraft(): PluginInstallDraft {
  return { source: "url", downloadURL: "", checksumSHA256: "", packageFile: null, replace: false, enable: false, busy: false, error: "", result: "" };
}

export function pluginInstallRequestBody(draft: PluginInstallDraft) {
  if (draft.source === "upload") {
    const form = new FormData();
    if (draft.packageFile) form.append("package", draft.packageFile);
    if (draft.checksumSHA256.trim()) form.append("checksum_sha256", draft.checksumSHA256.trim());
    form.append("replace", String(draft.replace));
    form.append("enable", String(draft.enable));
    return form;
  }
  return JSON.stringify({
    download_url: draft.downloadURL,
    checksum_sha256: draft.checksumSHA256,
    replace: draft.replace,
    enable: draft.enable,
  });
}
