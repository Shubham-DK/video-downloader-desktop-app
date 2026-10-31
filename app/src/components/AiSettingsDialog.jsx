import { useEffect, useState } from "react";
import { Check, CircleAlert, KeyRound, Loader2, ShieldCheck, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export default function AiSettingsDialog({ open, onOpenChange, config, onConfig }) {
  const [provider, setProvider] = useState("anthropic");
  const [model, setModel] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(null); // "save" | "test"
  const [result, setResult] = useState(null); // { ok, text }
  const [modelList, setModelList] = useState([]);
  const [cli, setCli] = useState(null); // sign-in state of the local CLIs, null while checking

  // Re-seed the form from the saved config each time the dialog opens.
  useEffect(() => {
    if (!open || !config) return;
    setProvider(config.provider);
    setModel(config.model);
    setBaseUrl(config.baseUrl);
    setKey("");
    setResult(null);
    setModelList([]);
  }, [open, config]);

  // Look for the Claude / Codex apps each time the dialog opens, so signing in
  // elsewhere and coming back is picked up.
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    setCli(null);
    window.api
      .sfxAiCliStatus()
      .then((s) => alive && setCli(s || {}))
      .catch(() => alive && setCli({}));
    return () => {
      alive = false;
    };
  }, [open]);

  if (!config) return null;
  const meta = config.providers.find((p) => p.id === provider) || config.providers[0];
  const hasKey = meta.hasKey;
  const isCli = meta.kind === "cli";
  const cliState = isCli && cli ? cli[provider] : null;
  const cliName = provider === "claude-cli" ? "Claude Code" : "Codex";
  const cliBlocked = isCli && (!cliState || !cliState.found || cliState.signedIn === false);

  const changeProvider = (id) => {
    const next = config.providers.find((p) => p.id === id);
    setProvider(id);
    setModel(id === config.provider ? config.model : next.defaultModel);
    setBaseUrl(id === config.provider ? config.baseUrl : next.defaultBaseUrl);
    setKey("");
    setResult(null);
    setModelList([]);
  };

  const save = async (extra = {}) => {
    const res = await window.api.sfxAiSet({ provider, model, baseUrl, ...extra });
    if (res?.error) {
      setResult({ ok: false, text: res.error });
      return false;
    }
    onConfig(res.config);
    return true;
  };

  const handleSave = async () => {
    setBusy("save");
    const ok = await save(key.trim() ? { key: key.trim() } : {});
    setBusy(null);
    if (ok) {
      setKey("");
      setResult({ ok: true, text: "Saved." });
    }
  };

  const handleTest = async () => {
    setBusy("test");
    setResult(null);
    if (!(await save(key.trim() ? { key: key.trim() } : {}))) {
      setBusy(null);
      return;
    }
    setKey("");
    const res = await window.api.sfxAiTest();
    setBusy(null);
    setResult(
      res?.error
        ? { ok: false, text: res.error }
        : { ok: true, text: "Connected — the provider answered." }
    );
  };

  const handleLoadModels = async () => {
    setBusy("models");
    setResult(null);
    if (!(await save(key.trim() ? { key: key.trim() } : {}))) {
      setBusy(null);
      return;
    }
    setKey("");
    const res = await window.api.sfxAiModels();
    setBusy(null);
    if (res?.error) setResult({ ok: false, text: res.error });
    else setModelList(res.models || []);
  };

  const handleRemoveKey = async () => {
    setBusy("save");
    await save({ key: null });
    setBusy(null);
    setResult({ ok: true, text: "Key removed." });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-md overflow-y-auto" data-tour="sfx-ai-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="size-4" /> AI provider
          </DialogTitle>
          <DialogDescription>
            Used to sort your sounds into categories, tags and “good for” scenes.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3.5">
          <div className="space-y-1.5">
            <Label>Provider</Label>
            <Select value={provider} onValueChange={changeProvider}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {config.providers.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ai-model">Model</Label>
            {meta.models.length > 0 ? (
              <Select value={model} onValueChange={setModel}>
                <SelectTrigger id="ai-model" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {meta.models.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <div className="flex gap-1.5">
                <Input
                  id="ai-model"
                  list="ai-model-options"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder={isCli ? "leave empty for the app's default" : "model name"}
                />
                <datalist id="ai-model-options">
                  {modelList.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
                {!isCli && (
                  <Button
                    variant="outline"
                    onClick={handleLoadModels}
                    disabled={!!busy || (!hasKey && !key.trim() && meta.needsKey)}
                  >
                    {busy === "models" && <Loader2 className="animate-spin" />}
                    Load list
                  </Button>
                )}
              </div>
            )}
            {modelList.length > 0 && (
              <p className="text-[11px] text-muted-foreground">
                {modelList.length} models available — start typing to pick one.
              </p>
            )}
          </div>

          {provider === "openai" && (
            <div className="space-y-1.5">
              <Label htmlFor="ai-base">Base URL</Label>
              <Input
                id="ai-base"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.openai.com/v1"
              />
              <p className="text-[11px] text-muted-foreground">
                Works with OpenAI, OpenRouter, or a local server such as Ollama
                (http://localhost:11434/v1) or LM Studio.
              </p>
            </div>
          )}

          {isCli ? (
            <div className="space-y-2 rounded-md border bg-inset p-2.5 text-[11.5px] leading-snug">
              <div className="flex items-center gap-2 font-semibold">
                <Terminal className="size-3.5" />
                {cliName} on this Mac
                {!cliState && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
              </div>
              {cliState && cliState.found && cliState.signedIn !== false && (
                <p className="flex items-center gap-1.5 text-ok">
                  <Check className="size-3.5" /> {cliState.detail || "Found"} — no API key needed.
                </p>
              )}
              {cliState && !cliState.found && (
                <p className="flex items-start gap-1.5 text-destructive">
                  <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
                  <span>
                    {cliName} isn't installed.{" "}
                    {provider === "claude-cli"
                      ? "Install Claude Code and run `claude` once to sign in with your Claude account."
                      : "Install the Codex CLI and run `codex login` to sign in with ChatGPT."}
                  </span>
                </p>
              )}
              {cliState && cliState.found && cliState.signedIn === false && (
                <p className="flex items-start gap-1.5 text-destructive">
                  <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
                  <span>
                    Installed but not signed in. Run{" "}
                    {provider === "claude-cli" ? "`claude`" : "`codex login`"} in Terminal, sign in,
                    then reopen this dialog.
                  </span>
                </p>
              )}
              <p className="text-muted-foreground">
                Uses your own {provider === "claude-cli" ? "Claude" : "ChatGPT"} plan through the
                app you already signed in to, so runs count toward <b>that plan's usage limits</b>.
                Creator Toolkit never sees your login.
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="ai-key">
                API key{" "}
                {!meta.needsKey && (
                  <span className="font-normal text-muted-foreground">
                    (optional for local servers)
                  </span>
                )}
              </Label>
              <Input
                id="ai-key"
                type="password"
                autoComplete="off"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder={hasKey ? "•••••••• saved — type to replace" : meta.keyHint || "sk-…"}
              />
              {meta.keyHelp && (
                <p className="text-[11px] leading-snug text-muted-foreground">{meta.keyHelp}</p>
              )}
              {!config.secureStorage && (
                <p className="text-[11px] text-destructive">
                  Secure key storage isn't available on this system, so keys can't be saved.
                </p>
              )}
            </div>
          )}

          <div className="flex items-start gap-2 rounded-md border bg-inset p-2.5 text-[11.5px] leading-snug text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-ok" />
            <span>
              {isCli
                ? "Nothing is stored by this app. "
                : "The key is encrypted with your system keychain and only ever used by the app's background process. "}
              For each sound we send the <b>file name, folder names and measured audio numbers</b>{" "}
              (length, loudness, brightness…) — never the audio itself.
            </span>
          </div>

          {result && (
            <p
              className={
                result.ok ? "flex items-center gap-1.5 text-xs text-ok" : "text-xs text-destructive"
              }
            >
              {result.ok && <Check className="size-3.5" />}
              {result.text}
            </p>
          )}
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <div>
            {hasKey && (
              <Button variant="ghost" size="sm" onClick={handleRemoveKey} disabled={!!busy}>
                Remove key
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={handleTest}
              disabled={!!busy || cliBlocked || (!hasKey && !key.trim() && meta.needsKey)}
            >
              {busy === "test" && <Loader2 className="animate-spin" />}
              Test connection
            </Button>
            <Button onClick={handleSave} disabled={!!busy}>
              {busy === "save" && <Loader2 className="animate-spin" />}
              Save
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
