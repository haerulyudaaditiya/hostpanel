import { Eye, EyeOff, Info, Plus, ShieldAlert, Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Modal } from "@/components/shared/modal";
import { StatusIndicator } from "@/components/shared/status-indicator";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { api, type PanelDomain } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatApiError } from "@/lib/error-messages";

interface DomainEnvTabProps {
  domain: PanelDomain;
}

type EditorMode = "form" | "text";

type EnvLine =
  | { id: string; kind: "raw"; raw: string }
  | { id: string; kind: "pair"; key: string; value: string; sep: string };

const SECRET_KEY_RE = /KEY|SECRET|PASSWORD|PASS|TOKEN|AUTH|PRIVATE/i;
const MAX_ENV_BYTES = 64 * 1024;

function isSecretKey(key: string): boolean {
  return SECRET_KEY_RE.test(key);
}

function normalizeNewlines(raw: string): string {
  return raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function DomainEnvTabBody({ domain }: DomainEnvTabProps) {
  const nextRowIdRef = useRef(1);
  const allocId = useCallback(() => {
    const id = `env-${nextRowIdRef.current}`;
    nextRowIdRef.current += 1;
    return id;
  }, []);

  const parseEnvLines = useCallback(
    (content: string): EnvLine[] => {
      if (content === "") {
        return [];
      }
      return normalizeNewlines(content)
        .split("\n")
        .map((line) => {
          const trimmed = line.trim();
          if (trimmed === "" || trimmed.startsWith("#")) {
            return { id: allocId(), kind: "raw", raw: line };
          }
          const eqIdx = line.indexOf("=");
          if (eqIdx === -1) {
            return { id: allocId(), kind: "raw", raw: line };
          }
          const rawKey = line.slice(0, eqIdx);
          const rawVal = line.slice(eqIdx + 1);
          const trailingKeySpace = rawKey.length - rawKey.trimEnd().length;
          const leadingValSpace = rawVal.length - rawVal.trimStart().length;
          const sep =
            rawKey.slice(rawKey.length - trailingKeySpace) +
            "=" +
            rawVal.slice(0, leadingValSpace);
          return {
            id: allocId(),
            kind: "pair",
            key: rawKey.trim(),
            value: rawVal.trimStart(),
            sep,
          };
        });
    },
    [allocId],
  );

  const serializeEnvLines = (lines: EnvLine[]): string =>
    lines
      .map((line) => (line.kind === "raw" ? line.raw : `${line.key}${line.sep}${line.value}`))
      .join("\n");

  const modeLabelId = useId();
  const textareaId = useId();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [exists, setExists] = useState(false);
  const [savedContent, setSavedContent] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [formLines, setFormLines] = useState<EnvLine[]>([]);
  const [mode, setMode] = useState<EditorMode>("form");
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});

  const [exampleExists, setExampleExists] = useState(false);
  const [exampleFilename, setExampleFilename] = useState("");
  const [exampleContent, setExampleContent] = useState("");
  const [confirmLoadExampleOpen, setConfirmLoadExampleOpen] = useState(false);

  const applyContent = useCallback(
    (next: string) => {
      const normalized = normalizeNewlines(next);
      setDraftContent(normalized);
      setFormLines(parseEnvLines(normalized));
      setRevealedIds({});
    },
    [parseEnvLines],
  );

  const loadEnv = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setSaveError(null);
    try {
      const res = await api.panelGetDomainEnv(domain.id);
      const normalized = normalizeNewlines(res.content ?? "");
      setExists(res.exists);
      setSavedContent(normalized);
      setDraftContent(normalized);
      setFormLines(parseEnvLines(normalized));
      setRevealedIds({});
      setExampleExists(res.example_exists);
      setExampleFilename(res.example_filename ?? "");
      setExampleContent(normalizeNewlines(res.example_content ?? ""));
    } catch (err) {
      setLoadError(formatApiError(err, "Gagal memuat file .env."));
    } finally {
      setLoading(false);
    }
  }, [domain.id, parseEnvLines]);

  useEffect(() => {
    void loadEnv();
  }, [loadEnv]);

  const isDirty = draftContent !== savedContent;
  const draftBytes = useMemo(() => utf8ByteLength(draftContent), [draftContent]);

  const pairRows = useMemo(
    () => formLines.filter((line): line is Extract<EnvLine, { kind: "pair" }> => line.kind === "pair"),
    [formLines],
  );

  const preservedMetaCount = useMemo(
    () => formLines.filter((line) => line.kind === "raw" && line.raw.trim() !== "").length,
    [formLines],
  );

  function handleModeChange(next: EditorMode) {
    if (next === mode) {
      return;
    }
    if (next === "form") {
      setFormLines(parseEnvLines(draftContent));
    } else {
      setDraftContent(serializeEnvLines(formLines));
    }
    setMode(next);
  }

  function handlePairChange(id: string, field: "key" | "value", value: string) {
    setSaveError(null);
    setFormLines((prev) => {
      const next = prev.map((line) => {
        if (line.kind !== "pair" || line.id !== id) {
          return line;
        }
        return field === "key" ? { ...line, key: value } : { ...line, value };
      });
      setDraftContent(serializeEnvLines(next));
      return next;
    });
  }

  function handleAddPair() {
    setSaveError(null);
    setFormLines((prev) => {
      const next: EnvLine[] = [...prev, { id: allocId(), kind: "pair", key: "", value: "", sep: "=" }];
      setDraftContent(serializeEnvLines(next));
      return next;
    });
  }

  function handleDeletePair(id: string) {
    setSaveError(null);
    setFormLines((prev) => {
      const next = prev.filter((line) => line.id !== id);
      setDraftContent(serializeEnvLines(next));
      return next;
    });
  }

  function handleTextChange(value: string) {
    setSaveError(null);
    const normalized = normalizeNewlines(value);
    setDraftContent(normalized);
  }

  function toggleReveal(id: string) {
    setRevealedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function handleRequestLoadExample() {
    if (!exampleExists) {
      return;
    }
    if (draftContent.trim() !== "") {
      setConfirmLoadExampleOpen(true);
      return;
    }
    applyExample();
  }

  function applyExample() {
    applyContent(exampleContent);
    setSaveError(null);
    setConfirmLoadExampleOpen(false);
    toast.success(`Template ${exampleFilename} dimuat ke editor`);
  }

  function handleResetDraft() {
    applyContent(savedContent);
    setSaveError(null);
  }

  async function handleSave() {
    if (!isDirty || saving) {
      return;
    }
    if (draftBytes > MAX_ENV_BYTES) {
      setSaveError("Ukuran file .env melebihi batas maksimal 64 KB.");
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const res = await api.panelSaveDomainEnv(domain.id, draftContent);
      setExists(true);
      setSavedContent(draftContent);
      toast.success(`File .env disimpan (${res.lines} baris)`);
    } catch (err) {
      setSaveError(formatApiError(err, "Gagal menyimpan file .env."));
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-14 w-full rounded-lg" />
        <Skeleton className="h-72 w-full rounded-lg" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-text-primary"
      >
        <span>{loadError}</span>
        <Button type="button" variant="secondary" size="sm" onClick={() => void loadEnv()}>
          Coba lagi
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2.5 rounded-lg border border-border-hairline bg-surface-inset px-3.5 py-3 text-xs leading-relaxed text-text-secondary">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" strokeWidth={1.5} aria-hidden="true" />
        <p>
          File disimpan di <span className="font-mono text-text-primary">/{domain.subdomain}/public_html/.env</span>,
          diblokir dari akses web publik (404), dan dipertahankan otomatis saat Git Deploy berjalan.
        </p>
      </div>

      <section className="surface-card rounded-lg p-5">
        <div className="flex flex-col gap-3 border-b border-border-hairline pb-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-text-primary">
                Environment (.env)
              </h3>
              <StatusIndicator
                tone={exists ? "active" : "neutral"}
                label={exists ? "Tersedia" : "Belum dibuat"}
              />
            </div>
            <p className="text-xs text-text-muted tabular-nums">
              {pairRows.length} variabel · {draftBytes} byte / 64 KB
              {isDirty ? " · Perubahan belum disimpan" : ""}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {exampleExists ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={saving}
                onClick={handleRequestLoadExample}
                className="h-11 sm:h-9"
              >
                Muat dari {exampleFilename}
              </Button>
            ) : null}
            <span id={modeLabelId} className="sr-only">
              Mode editor environment
            </span>
            <SegmentedControl<EditorMode>
              ariaLabelledBy={modeLabelId}
              value={mode}
              onChange={handleModeChange}
              options={[
                { value: "form", label: "Mode Form", disabled: saving },
                { value: "text", label: "Mode Teks", disabled: saving },
              ]}
            />
          </div>
        </div>

        <div className="mt-4">
          {mode === "form" ? (
            <div className="space-y-3">
              {pairRows.length === 0 ? (
                <div className="rounded-md border border-border-hairline bg-surface-inset px-4 py-6 text-center">
                  <p className="text-sm font-medium text-text-primary">
                    Belum ada variabel environment
                  </p>
                  <p className="mt-1 text-xs text-text-secondary">
                    Tambahkan variabel satu per satu, tempel isi file di Mode Teks,
                    {exampleExists ? ` atau muat template dari ${exampleFilename}.` : " atau mulai dari kosong."}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={handleAddPair}
                      className="h-11 sm:h-9"
                    >
                      <Plus className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                      <span>Tambah Variabel</span>
                    </Button>
                    {exampleExists ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={handleRequestLoadExample}
                        className="h-11 sm:h-9"
                      >
                        Muat dari {exampleFilename}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] gap-2 px-1 text-[11px] font-medium uppercase tracking-wider text-text-muted sm:grid">
                    <span>Key</span>
                    <span>Value</span>
                    <span className="w-[76px] text-right">Aksi</span>
                  </div>
                  {pairRows.map((row) => {
                    const secret = isSecretKey(row.key);
                    const revealed = Boolean(revealedIds[row.id]);
                    return (
                      <div
                        key={row.id}
                        className="grid grid-cols-1 gap-2 rounded-md border border-border-hairline bg-surface-inset p-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] sm:items-center sm:border-transparent sm:bg-transparent sm:p-0"
                      >
                        <div className="min-w-0">
                          <Label className="mb-1 block text-[11px] text-text-muted sm:sr-only">
                            Key
                          </Label>
                          <Input
                            value={row.key}
                            onChange={(e) => handlePairChange(row.id, "key", e.target.value)}
                            placeholder="APP_ENV"
                            autoComplete="off"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            disabled={saving}
                            aria-label="Nama variabel environment"
                            className="h-11 font-mono text-xs sm:h-9"
                          />
                        </div>
                        <div className="min-w-0">
                          <Label className="mb-1 block text-[11px] text-text-muted sm:sr-only">
                            Value
                          </Label>
                          <Input
                            type={secret && !revealed ? "password" : "text"}
                            value={row.value}
                            onChange={(e) => handlePairChange(row.id, "value", e.target.value)}
                            placeholder="production"
                            autoComplete={secret ? "new-password" : "off"}
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            disabled={saving}
                            aria-label={`Nilai variabel ${row.key || "environment"}`}
                            className="h-11 font-mono text-xs sm:h-9"
                          />
                        </div>
                        <div className="flex items-center justify-end gap-1 sm:w-[76px]">
                          {secret ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => toggleReveal(row.id)}
                              disabled={saving}
                              aria-label={
                                revealed
                                  ? `Sembunyikan nilai ${row.key}`
                                  : `Tampilkan nilai ${row.key}`
                              }
                              className="h-11 w-11 text-text-muted [@media(hover:hover)]:hover:text-text-primary sm:h-9 sm:w-9"
                            >
                              {revealed ? (
                                <EyeOff className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                              ) : (
                                <Eye className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                              )}
                            </Button>
                          ) : (
                            <span className="hidden h-9 w-9 sm:inline-block" aria-hidden="true" />
                          )}
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => handleDeletePair(row.id)}
                            disabled={saving}
                            aria-label={`Hapus variabel ${row.key || "baru"}`}
                            className="h-11 w-11 text-text-muted [@media(hover:hover)]:hover:text-destructive sm:h-9 sm:w-9"
                          >
                            <Trash2 className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={saving}
                      onClick={handleAddPair}
                      className="h-11 sm:h-9"
                    >
                      <Plus className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                      <span>Tambah Variabel</span>
                    </Button>
                    {preservedMetaCount > 0 ? (
                      <p className="text-xs text-text-muted tabular-nums">
                        {preservedMetaCount} baris komentar dipertahankan otomatis saat disimpan.
                      </p>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <Label htmlFor={textareaId} className="text-xs text-text-secondary">
                Isi file .env (format KEY=VALUE, komentar diawali #)
              </Label>
              <textarea
                id={textareaId}
                value={draftContent}
                onChange={(e) => handleTextChange(e.target.value)}
                disabled={saving}
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                placeholder={"APP_ENV=production\nDB_CONNECTION=mysql\nDB_HOST=127.0.0.1"}
                className="min-h-[320px] w-full resize-y rounded-md border border-border-hairline bg-surface-inset px-3.5 py-3 font-mono text-xs leading-relaxed text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent disabled:opacity-50"
              />
            </div>
          )}
        </div>

        {saveError ? (
          <div
            role="alert"
            className="mt-4 rounded-md border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-xs font-medium text-destructive"
          >
            {saveError}
          </div>
        ) : null}

        <div className="mt-5 flex flex-col-reverse gap-2 border-t border-border-hairline pt-4 sm:flex-row sm:items-center sm:justify-end">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!isDirty || saving}
            onClick={handleResetDraft}
            className="h-11 sm:h-9"
          >
            Batal Perubahan
          </Button>
          <Button
            type="button"
            size="sm"
            loading={saving}
            disabled={!isDirty || saving}
            onClick={() => void handleSave()}
            className="h-11 sm:h-9"
          >
            {saving ? "Menyimpan..." : "Simpan .env"}
          </Button>
        </div>
      </section>

      <Modal
        open={confirmLoadExampleOpen}
        onClose={() => setConfirmLoadExampleOpen(false)}
        title={`Muat Template ${exampleFilename}`}
        description="Isi editor saat ini akan diganti dengan isi template starter. Perubahan belum tersimpan sampai Anda menekan Simpan .env."
      >
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setConfirmLoadExampleOpen(false)}
          >
            Batal
          </Button>
          <Button type="button" onClick={applyExample}>
            Ganti Isi Editor
          </Button>
        </div>
      </Modal>
    </div>
  );
}

export function DomainEnvTab({ domain }: DomainEnvTabProps) {
  const { impersonatedBy } = useAuth();

  if (impersonatedBy !== null) {
    return (
      <section className="surface-card rounded-lg p-6">
        <div className="flex items-start gap-3">
          <ShieldAlert
            className="mt-0.5 h-5 w-5 shrink-0 text-status-pending"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <div className="space-y-1">
            <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-text-primary">
              Akses .env Dinonaktifkan Sementara
            </h3>
            <p className="text-sm text-text-secondary">
              Untuk menjaga keamanan credential sensitif akun Anda, pembacaan dan perubahan file{" "}
              <span className="font-mono">.env</span> dinonaktifkan selama mode bantuan admin.
            </p>
          </div>
        </div>
      </section>
    );
  }

  return <DomainEnvTabBody domain={domain} />;
}
