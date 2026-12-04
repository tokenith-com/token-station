import { Alert, Textarea, Button, Input, Select, UnstyledButton, FilterBar } from "@/components/ui";
import { formatWalletMicros, getPlaygroundWallet, type Wallet } from "../resources/wallet";
import { providerBlockedAddressMessage } from "../resources/provider-network-errors";
import {
  ArrowDown,
  ArrowRight,
  Check,
  Code2,
  Copy,
  Download,
  ImagePlus,
  KeyRound,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type ApiContext,
  type ApiExampleLanguage,
  type AppData,
  type PlaygroundChatPayload,
  type PlaygroundRouteAttempt,
  type PlaygroundStreamEvent,
} from "../core/types";
import { modelCategory, modelCategoryLabel } from "../domain/catalog";
import { copyText } from "../domain/clipboard";
import {
  activeRouteCount,
  apiExampleLanguages,
  apiExampleScripts,
  extractAssistantText,
  formatBytes,
  playgroundModels,
  routeStrategyLabel,
  uniqueUIID,
} from "../domain/formatting";
import {
  type PlaygroundImageAttachment,
  type PlaygroundImageSelectionError,
  type PlaygroundRequestContent,
  modelSupportsPlaygroundImages,
  playgroundAttachmentBytes,
  playgroundImageMIMETypes,
  playgroundImagesForExport,
  playgroundMaxImagesPerMessage,
  playgroundMessageContent,
  validatePlaygroundImageSelection,
} from "../domain/playground-images";
import {
  clampPlaygroundMaxTokens,
  hasPlaygroundUsage,
  playgroundMaxTokenLimit,
  playgroundReasoningEfforts,
  selectPlaygroundCandidateBranch,
} from "../domain/playground-logic";
import { playgroundMissingStreamBodyCode, streamPlaygroundChat } from "../resources/playground-stream";
import { activeLanguage, countWithUnit, defaultPlaygroundSystemPrompt, isDefaultPlaygroundSystemPrompt, languageLocale, tx } from "../i18n/runtime";
import { isAuthExpiredError } from "../resources/payloads";
import { DetailField } from "./audit";
import { PlaygroundSendModeMenu, shouldSendOnKeyDown, usePlaygroundSendMode } from "./playground-send-mode";

type PlaygroundCandidateStatus = "streaming" | "completed" | "failed" | "cancelled";

type PlaygroundCandidate = {
  id: string;
  model: string;
  content: string;
  status: PlaygroundCandidateStatus;
  startedAt: string;
  localStartedMS: number;
  requestID?: string;
  mode?: "stream" | "buffered";
  liveTTFTMS?: number;
  result?: PlaygroundChatPayload;
  error?: string;
  blocked?: boolean;
};

type PlaygroundTurn = {
  id: string;
  userContent: string;
  userImages: PlaygroundImageAttachment[];
  userCreatedAt: string;
  candidates: PlaygroundCandidate[];
  selectedCandidateID: string;
};

type PlaygroundRequestMessage = { role: "system" | "user" | "assistant"; content: PlaygroundRequestContent };

const playgroundDateTimeOptions: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  timeZoneName: "short",
};

const playgroundClockOptions: Intl.DateTimeFormatOptions = {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
};

const playgroundDateTimeFormatters = new Map<string, Intl.DateTimeFormat>();
const playgroundClockFormatters = new Map<string, Intl.DateTimeFormat>();
const playgroundIntegerFormatters = new Map<string, Intl.NumberFormat>();
const playgroundDecimalFormatters = new Map<string, Intl.NumberFormat>();
const playgroundUSDFormatters = new Map<string, Intl.NumberFormat>();

function playgroundFormatter(cache: Map<string, Intl.DateTimeFormat>, options: Intl.DateTimeFormatOptions) {
  const locale = languageLocale();
  const cached = cache.get(locale);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat(locale, options);
  cache.set(locale, formatter);
  return formatter;
}

function playgroundNumberFormatter(cache: Map<string, Intl.NumberFormat>, options: Intl.NumberFormatOptions) {
  const locale = languageLocale();
  const cached = cache.get(locale);
  if (cached) return cached;
  const formatter = new Intl.NumberFormat(locale, options);
  cache.set(locale, formatter);
  return formatter;
}

function formatPlaygroundInteger(value?: number) {
  return value === undefined || !Number.isFinite(value)
    ? "-"
    : playgroundNumberFormatter(playgroundIntegerFormatters, { maximumFractionDigits: 0 }).format(value);
}

function formatPlaygroundDecimal(value?: number) {
  return value === undefined || !Number.isFinite(value)
    ? "-"
    : playgroundNumberFormatter(playgroundDecimalFormatters, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
}

function formatPlaygroundUSD(value?: number) {
  return value === undefined || !Number.isFinite(value)
    ? "-"
    : playgroundNumberFormatter(playgroundUSDFormatters, {
      style: "currency",
      currency: "USD",
      currencyDisplay: "narrowSymbol",
      minimumFractionDigits: 6,
      maximumFractionDigits: 6,
    }).format(value);
}

function playgroundImageSelectionErrorText(error: PlaygroundImageSelectionError) {
  switch (error) {
    case "too_many_images": return tx("每条消息最多上传 4 张图片。");
    case "unsupported_type": return tx("仅支持 JPEG、PNG 和 WebP 图片。");
    case "image_too_large": return tx("单张图片不能超过 5 MiB。");
    case "conversation_too_large": return tx("当前会话图片总量不能超过 12 MiB，请删除图片或新建会话。");
  }
}

function selectedCandidate(turn: PlaygroundTurn) {
  return turn.candidates.find((candidate) => candidate.id === turn.selectedCandidateID) ?? turn.candidates.at(-1);
}

function requestMessagesForNewTurn(turns: PlaygroundTurn[], systemPrompt: string, userContent: string, userImages: PlaygroundImageAttachment[]) {
  const messages: PlaygroundRequestMessage[] = [];
  if (systemPrompt.trim()) messages.push({ role: "system", content: systemPrompt.trim() });
  for (const turn of turns) {
    messages.push({ role: "user", content: playgroundMessageContent(turn.userContent, turn.userImages) });
    const candidate = selectedCandidate(turn);
    if (candidate?.content) messages.push({ role: "assistant", content: candidate.content });
  }
  messages.push({ role: "user", content: playgroundMessageContent(userContent, userImages) });
  return messages;
}

function requestMessagesForRerun(turns: PlaygroundTurn[], turnIndex: number, systemPrompt: string) {
  const messages: PlaygroundRequestMessage[] = [];
  if (systemPrompt.trim()) messages.push({ role: "system", content: systemPrompt.trim() });
  turns.slice(0, turnIndex + 1).forEach((turn, index) => {
    messages.push({ role: "user", content: playgroundMessageContent(turn.userContent, turn.userImages) });
    if (index < turnIndex) {
      const candidate = selectedCandidate(turn);
      if (candidate?.content) messages.push({ role: "assistant", content: candidate.content });
    }
  });
  return messages;
}

function readPlaygroundImage(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("invalid_image_data"));
    reader.onerror = () => reject(reader.error ?? new Error("image_read_failed"));
    reader.readAsDataURL(file);
  });
}

function formatDuration(milliseconds?: number) {
  if (milliseconds === undefined || !Number.isFinite(milliseconds)) return "-";
  if (milliseconds < 1000) return `${formatPlaygroundInteger(Math.max(0, milliseconds))}ms`;
  return `${formatPlaygroundDecimal(milliseconds / 1000)}s`;
}

function formatRate(value?: number) {
  return value === undefined || !Number.isFinite(value) ? "-" : `${formatPlaygroundDecimal(value)} tok/s`;
}

function formatClock(value?: string) {
  if (!value) return "-";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "-" : playgroundFormatter(playgroundClockFormatters, playgroundClockOptions).format(parsed);
}

function formatDateTime(value?: string) {
  if (!value) return "-";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "-" : playgroundFormatter(playgroundDateTimeFormatters, playgroundDateTimeOptions).format(parsed);
}

function prettyJSON(value: unknown) {
  return JSON.stringify(value ?? {}, null, 2);
}

function numericParameter(value: string) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function routeHasDetails(payload?: PlaygroundChatPayload) {
  const route = payload?.route;
  return Boolean(route?.route_id || route?.provider_id || route?.resource_id || route?.provider_model);
}

type PlaygroundProps = {
  personal?: boolean;
  onRecharge?: () => void;
  api: ApiContext;
  data: AppData;
  canViewRoutes: boolean;
  currentUserID: string;
  onCreateKey?: () => void;
};

// Playground traffic is billed to one of the caller's own keys, mirroring the
// backend ownership rule so the selector never offers a key the server rejects.
function playgroundKeyOwnedBy(key: AppData["keys"][number], userID: string) {
  const owner = key.owner_user_id?.trim();
  return owner ? owner === userID : key.metadata?.created_by === userID;
}

// Conversation turns live in component state, so persist them per user to
// survive navigating away from the playground and reloading the page.
function playgroundHistoryKey(userID: string) {
  return `tokenhub.playground.turns.${userID}`;
}

function loadPlaygroundHistory(userID: string): PlaygroundTurn[] {
  if (typeof window === "undefined" || !userID) return [];
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(playgroundHistoryKey(userID)) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return (parsed as PlaygroundTurn[]).map((turn) => ({
      ...turn,
      userImages: turn.userImages ?? [],
      candidates: (turn.candidates ?? []).map((candidate) => candidate.status === "streaming" ? { ...candidate, status: "cancelled" as const } : candidate),
    }));
  } catch {
    return [];
  }
}

function savePlaygroundHistory(userID: string, turns: PlaygroundTurn[]) {
  if (typeof window === "undefined" || !userID) return;
  const key = playgroundHistoryKey(userID);
  try {
    if (turns.length === 0) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(turns));
  } catch {
    // Quota exceeded (usually large images): keep the text history instead.
    try {
      window.localStorage.setItem(key, JSON.stringify(turns.map((turn) => ({ ...turn, userImages: [] }))));
    } catch {
      window.localStorage.removeItem(key);
    }
  }
}


export function PlaygroundPage(props: PlaygroundProps) {
  return (
    <section className="playground-page">
      <PlaygroundPanel {...props} />
    </section>
  );
}

export function PlaygroundPanel({ api, data, canViewRoutes, currentUserID, onCreateKey, personal, onRecharge }: PlaygroundProps) {
  const [wallet, setWallet] = useState<Wallet | null>();
  const [walletError, setWalletError] = useState(false);
  const [walletRejected, setWalletRejected] = useState(false);
  const { baseURL, adminToken } = api;
  const refreshWallet = useCallback(async (signal?: AbortSignal) => {
    if (!personal) return;
    try {
      const next = await getPlaygroundWallet({ baseURL, adminToken }, signal);
      if (!signal?.aborted) {
        setWallet(next);
        setWalletError(false);
      }
    } catch {
      if (!signal?.aborted) setWalletError(true);
    }
  }, [personal, baseURL, adminToken]);
  useEffect(() => {
    const controller = new AbortController();
    void refreshWallet(controller.signal);
    return () => controller.abort();
  }, [refreshWallet]);
  const prepaid = personal && wallet?.prepaid_usage;
  const walletBlocked = Boolean(personal && (wallet === undefined || walletError || prepaid && wallet.available_micros <= 0));

  const models = useMemo(() => {
    const candidates = playgroundModels(data, canViewRoutes);
    return canViewRoutes ? candidates.filter((model) => activeRouteCount(model.name, data) > 0) : candidates;
  }, [data, canViewRoutes]);
  const keys = useMemo(
    () => (data.keys ?? []).filter((key) => key.status === "active" && playgroundKeyOwnedBy(key, currentUserID)),
    [data.keys, currentUserID],
  );
  const [modelName, setModelName] = useState(models[0]?.name ?? "");
  const [apiKeyID, setAPIKeyID] = useState(keys[0]?.id ?? "");
  const [pendingModelName, setPendingModelName] = useState("");
  const [turns, setTurns] = useState<PlaygroundTurn[]>(() => loadPlaygroundHistory(currentUserID));
  const [draft, setDraft] = useState("");
  const [sendMode, setSendMode] = usePlaygroundSendMode();
  const [images, commitImages] = useState<PlaygroundImageAttachment[]>([]);
  const [systemPrompt, setSystemPrompt] = useState(defaultPlaygroundSystemPrompt);
  const [responseFormat, setResponseFormat] = useState("text");
  const [maxTokens, setMaxTokens] = useState("4096");
  const [temperature, setTemperature] = useState("0.7");
  const [topP, setTopP] = useState("1.0");
  const [reasoningEffort, setReasoningEffort] = useState("");
  const [presencePenalty, setPresencePenalty] = useState("0.0");
  const [frequencyPenalty, setFrequencyPenalty] = useState("0.0");
  const [minP, setMinP] = useState("0.00");
  const [topK, setTopK] = useState("50");
  const [showCode, setShowCode] = useState(false);
  const [showModelDetails, setShowModelDetails] = useState(false);
  const [loading, setLoading] = useState(false);
  const [imageUploadPending, setImageUploadPending] = useState(false);
  const [error, setError] = useState("");
  const [nowMS, setNowMS] = useState(Date.now());
  const [showNewContent, setShowNewContent] = useState(false);
  const activeRequestRef = useRef<AbortController | null>(null);
  const chatRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const imagesRef = useRef<PlaygroundImageAttachment[]>([]);
  const imageUploadPendingRef = useRef(false);
  const imageUploadGenerationRef = useRef(0);
  const conversationImageBytesRef = useRef(0);
  const isAtBottomRef = useRef(true);
  const selectedModel = models.find((model) => model.name === modelName);
  const supportsImages = !prepaid && modelSupportsPlaygroundImages(selectedModel);
  const conversationImageBytes = turns.reduce((total, turn) => total + playgroundAttachmentBytes(turn.userImages), 0);
  const hasConversationImages = conversationImageBytes > 0 || images.length > 0;
  const selectedModelRouteCount = canViewRoutes && selectedModel ? activeRouteCount(selectedModel.name, data) : 0;
  const contextWindow = selectedModel?.context_window ?? 0;
  const maxTokenLimit = playgroundMaxTokenLimit(selectedModel?.metadata?.max_output_tokens, contextWindow);
  const maxTokenMinimum = Math.min(128, maxTokenLimit);
  const maxTokenStep = maxTokenLimit < 128 ? 1 : 128;
  const inputPrice = selectedModel?.input_price_usd_per_1m ?? 0;
  const outputPrice = selectedModel?.output_price_usd_per_1m ?? 0;
  const supportedParameters = new Set(selectedModel?.supported_parameters ?? []);
  const supports = (parameter: string) => supportedParameters.has(parameter);
  const exposesReasoning = supports("reasoning") || supports("reasoning_effort") || Boolean(selectedModel?.capabilities?.includes("reasoning"));
  const reasoningEfforts = useMemo(() => exposesReasoning ? playgroundReasoningEfforts(selectedModel) : [], [exposesReasoning, selectedModel]);
  const supportsReasoningEffort = reasoningEfforts.length > 0;
  const advancedParameterCount = ["top_p", "presence_penalty", "frequency_penalty", "min_p", "top_k"].filter((parameter) => supports(parameter)).length;
  const lastCandidate = turns.at(-1) ? selectedCandidate(turns.at(-1)!) : undefined;
  const lastResult = lastCandidate?.result;

  function updateImages(next: PlaygroundImageAttachment[] | ((current: PlaygroundImageAttachment[]) => PlaygroundImageAttachment[])) {
    const value = typeof next === "function" ? next(imagesRef.current) : next;
    imagesRef.current = value;
    commitImages(value);
  }

  const invalidatePendingImageUploads = useCallback(() => {
    imageUploadGenerationRef.current += 1;
    imageUploadPendingRef.current = false;
    setImageUploadPending(false);
  }, []);

  const changeModelName = useCallback((nextModelName: string) => {
    invalidatePendingImageUploads();
    setModelName(nextModelName);
  }, [invalidatePendingImageUploads]);

  useEffect(() => {
    if (!modelName && models[0]?.name) changeModelName(models[0].name);
    if (modelName && !models.some((model) => model.name === modelName)) changeModelName(models[0]?.name ?? "");
  }, [changeModelName, modelName, models]);

  useEffect(() => {
    if (!keys.some((key) => key.id === apiKeyID)) setAPIKeyID(keys[0]?.id ?? "");
  }, [apiKeyID, keys]);

  useEffect(() => {
    savePlaygroundHistory(currentUserID, turns);
  }, [currentUserID, turns]);

  useEffect(() => {
    conversationImageBytesRef.current = conversationImageBytes;
  }, [conversationImageBytes]);

  useEffect(() => {
    if (!supportsImages) invalidatePendingImageUploads();
  }, [invalidatePendingImageUploads, supportsImages]);

  const languageVersion = activeLanguage;
  useEffect(() => {
    setSystemPrompt((current) => isDefaultPlaygroundSystemPrompt(current) ? defaultPlaygroundSystemPrompt() : current);
  }, [languageVersion]);

  useEffect(() => {
    const clamped = clampPlaygroundMaxTokens(numericParameter(maxTokens), maxTokenLimit);
    if (String(clamped) !== maxTokens) setMaxTokens(String(clamped));
  }, [maxTokenLimit, maxTokens]);

  useEffect(() => {
    if (reasoningEffort && !reasoningEfforts.includes(reasoningEffort)) setReasoningEffort("");
  }, [reasoningEffort, reasoningEfforts]);

  useEffect(() => () => {
    activeRequestRef.current?.abort();
    imageUploadGenerationRef.current += 1;
    imageUploadPendingRef.current = false;
  }, []);

  useEffect(() => {
    if (!loading) return;
    const timer = window.setInterval(() => setNowMS(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, [loading]);

  useEffect(() => {
    const element = chatRef.current;
    if (!element) return;
    window.requestAnimationFrame(() => {
      if (isAtBottomRef.current) {
        element.scrollTop = element.scrollHeight;
        setShowNewContent(false);
      } else {
        setShowNewContent(true);
      }
    });
  }, [turns]);

  function updateCandidate(turnID: string, candidateID: string, updater: (candidate: PlaygroundCandidate) => PlaygroundCandidate) {
    setTurns((current) => current.map((turn) => turn.id !== turnID ? turn : {
      ...turn,
      candidates: turn.candidates.map((candidate) => candidate.id === candidateID ? updater(candidate) : candidate),
    }));
  }

  function buildPayload(messages: PlaygroundRequestMessage[], requestModel: string) {
    const payload: Record<string, unknown> = {
      api_key_id: apiKeyID,
      model: requestModel,
      messages,
      max_tokens: clampPlaygroundMaxTokens(numericParameter(maxTokens), maxTokenLimit),
    };
    if (supports("temperature")) payload.temperature = numericParameter(temperature);
    if (supports("top_p")) payload.top_p = numericParameter(topP);
    if (supports("presence_penalty")) payload.presence_penalty = numericParameter(presencePenalty);
    if (supports("frequency_penalty")) payload.frequency_penalty = numericParameter(frequencyPenalty);
    if (supports("min_p")) payload.min_p = numericParameter(minP);
    if (supports("top_k")) payload.top_k = Math.round(numericParameter(topK) ?? 0);
    if (reasoningEfforts.includes(reasoningEffort)) payload.reasoning_effort = reasoningEffort;
    if (supports("response_format") && responseFormat !== "text") payload.response_format = { type: responseFormat };
    return payload;
  }

  async function runCandidate(turnID: string, candidateID: string, messages: PlaygroundRequestMessage[], requestModel: string, restoreDraft?: () => void) {
    setWalletRejected(false);
    const controller = new AbortController();
    activeRequestRef.current = controller;
    setLoading(true);
    let terminalEventSeen = false;
    try {
      await streamPlaygroundChat(api, buildPayload(messages, requestModel), controller.signal, (_name, event: PlaygroundStreamEvent) => {
        if (event.type === "started") {
          updateCandidate(turnID, candidateID, (candidate) => ({
            ...candidate,
            requestID: event.request_id,
            startedAt: event.started_at,
          }));
          return;
        }
        if (event.type === "delta") {
          updateCandidate(turnID, candidateID, (candidate) => {
            const gatewayStarted = new Date(candidate.startedAt).getTime();
            const received = new Date(event.received_at).getTime();
            return {
              ...candidate,
              content: candidate.content + event.delta,
              mode: event.mode,
              liveTTFTMS: candidate.liveTTFTMS ?? (Number.isFinite(gatewayStarted) && Number.isFinite(received) ? Math.max(0, received - gatewayStarted) : undefined),
            };
          });
          return;
        }
        if (event.type === "completed" || event.type === "failed" || event.type === "cancelled") {
          terminalEventSeen = true;
          updateCandidate(turnID, candidateID, (candidate) => ({
            ...candidate,
            status: event.type === "completed" ? "completed" : event.type === "cancelled" ? "cancelled" : "failed",
            result: event,
            requestID: event.request_id ?? candidate.requestID,
            mode: event.timing?.mode ?? candidate.mode,
            content: candidate.content || extractAssistantText(event) || (event.type === "completed" ? tx("模型没有返回可展示内容。") : candidate.content),
            error: providerBlockedAddressMessage(event.code, event.error_details) ?? event.error,
          }));
        }
      });
      if (!terminalEventSeen) throw new Error(tx("演练流提前结束，未收到完成事件"));
    } catch (caught) {
      if (isAuthExpiredError(caught)) return;
      if (caught instanceof Error && caught.message.includes("(wallet_insufficient_balance)")) {
        setWalletRejected(true);
        if (restoreDraft) {
          restoreDraft();
          setTurns((current) => current.filter((turn) => turn.id !== turnID));
          return;
        }
      }
      const cancelled = controller.signal.aborted || (caught instanceof DOMException && caught.name === "AbortError");
      const message = cancelled
        ? tx("已停止生成，保留部分输出")
        : caught instanceof Error && caught.message === playgroundMissingStreamBodyCode
          ? tx("浏览器未提供流式响应体")
          : caught instanceof Error ? caught.message : tx("演练请求失败");
      updateCandidate(turnID, candidateID, (candidate) => ({
        ...candidate,
        status: cancelled ? "cancelled" : "failed",
        error: message,
        blocked: !cancelled && message.startsWith(tx("请求已被内容安全策略阻断。")),
      }));
    } finally {
      if (activeRequestRef.current === controller) activeRequestRef.current = null;
      await refreshWallet();
      setLoading(false);
    }
  }

  function createCandidate(requestModel: string): PlaygroundCandidate {
    return {
      id: uniqueUIID("candidate"),
      model: requestModel,
      content: "",
      status: "streaming",
      startedAt: new Date().toISOString(),
      localStartedMS: Date.now(),
    };
  }

  function sendMessage(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const content = draft.trim();
    if ((!content && images.length === 0) || !modelName || !apiKeyID || loading || walletBlocked || imageUploadPendingRef.current) return;
    if (hasConversationImages && !supportsImages) {
      setError(tx("当前模型未声明图片输入能力。"));
      return;
    }
    const candidate = createCandidate(modelName);
    const submittedImages = images.slice();
    const turn: PlaygroundTurn = {
      id: uniqueUIID("turn"),
      userContent: content,
      userImages: submittedImages,
      userCreatedAt: new Date().toISOString(),
      candidates: [candidate],
      selectedCandidateID: candidate.id,
    };
    const messages = requestMessagesForNewTurn(turns, systemPrompt, content, submittedImages);
    isAtBottomRef.current = true;
    setTurns((current) => [...current, turn]);
    setDraft("");
    updateImages([]);
    void runCandidate(turn.id, candidate.id, messages, modelName, () => {
      setDraft(content);
      updateImages(submittedImages);
    });
  }

  function rerunTurn(turnID: string) {
    if (loading || !apiKeyID || walletBlocked) return;
    const turnIndex = turns.findIndex((turn) => turn.id === turnID);
    if (turnIndex < 0) return;
    const candidate = createCandidate(modelName);
    const branched = turns.slice(0, turnIndex + 1).map((turn, index) => index !== turnIndex ? turn : {
      ...turn,
      candidates: [...turn.candidates, candidate],
      selectedCandidateID: candidate.id,
    });
    const messages = requestMessagesForRerun(branched, turnIndex, systemPrompt);
    isAtBottomRef.current = true;
    setTurns(branched);
    void runCandidate(turnID, candidate.id, messages, modelName);
  }

  function selectCandidate(turnID: string, candidateID: string) {
    setTurns((current) => selectPlaygroundCandidateBranch(current, turnID, candidateID));
  }

  function requestModelChange(nextModelName: string) {
    if (nextModelName === modelName) {
      setPendingModelName("");
      return;
    }
    if (turns.length === 0 && images.length === 0) {
      changeModelName(nextModelName);
      return;
    }
    setPendingModelName(nextModelName);
  }

  function applyModelChange(keepContext: boolean) {
    if (!pendingModelName) return;
    const nextModel = models.find((model) => model.name === pendingModelName);
    if (keepContext && hasConversationImages && !modelSupportsPlaygroundImages(nextModel)) {
      setError(tx("包含图片的上下文不能切换到非视觉模型。"));
      return;
    }
    changeModelName(pendingModelName);
    setPendingModelName("");
    if (!keepContext) {
      setTurns([]);
      updateImages([]);
    }
    setError("");
  }

  function clearHistory() {
    activeRequestRef.current?.abort();
    invalidatePendingImageUploads();
    setTurns([]);
    updateImages([]);
    setError("");
  }

  async function addImages(selected: File[]) {
    if (selected.length === 0 || imageUploadPendingRef.current) return;
    if (!supportsImages) {
      setError(tx("当前模型未声明图片输入能力。"));
      return;
    }
    const candidates = selected.map((file) => ({ mediaType: file.type, sizeBytes: file.size }));
    const initialError = validatePlaygroundImageSelection(imagesRef.current, conversationImageBytesRef.current, candidates);
    if (initialError) {
      setError(playgroundImageSelectionErrorText(initialError));
      return;
    }
    const generation = imageUploadGenerationRef.current;
    imageUploadPendingRef.current = true;
    setImageUploadPending(true);
    try {
      const dataURLs = await Promise.all(selected.map(readPlaygroundImage));
      if (generation !== imageUploadGenerationRef.current) return;
      const attachments = selected.map((file, index) => ({
        id: uniqueUIID("image"),
        name: file.name,
        mediaType: file.type,
        sizeBytes: file.size,
        dataURL: dataURLs[index],
      }));
      const current = imagesRef.current;
      const currentError = validatePlaygroundImageSelection(current, conversationImageBytesRef.current, attachments);
      if (currentError) {
        setError(playgroundImageSelectionErrorText(currentError));
        return;
      }
      updateImages([...current, ...attachments]);
      setError("");
    } catch {
      if (generation === imageUploadGenerationRef.current) setError(tx("读取图片失败，请重新选择。"));
    } finally {
      if (generation === imageUploadGenerationRef.current) {
        imageUploadPendingRef.current = false;
        setImageUploadPending(false);
      }
    }
  }

  function exportSession() {
    const payload = {
      exported_at: new Date().toISOString(),
      model: modelName,
      system_prompt: systemPrompt,
      parameters: buildPayload([], modelName),
      turns: turns.map((turn) => ({
        ...turn,
        userImages: playgroundImagesForExport(turn.userImages),
      })),
    };
    const url = URL.createObjectURL(new Blob([prettyJSON(payload)], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `tokenstation-playground-${new Date().toISOString().replaceAll(":", "-")}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function handleChatScroll() {
    const element = chatRef.current;
    if (!element) return;
    const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
    isAtBottomRef.current = atBottom;
    if (atBottom) setShowNewContent(false);
  }

  function scrollToLatest() {
    const element = chatRef.current;
    if (!element) return;
    element.scrollTop = element.scrollHeight;
    isAtBottomRef.current = true;
    setShowNewContent(false);
  }

  return (
    <div className="playground-shell">
      <aside className="playground-config" aria-label={tx("模型配置")}>
        <label className="playground-model-select">
          <Select aria-label={tx("选择模型")} value={pendingModelName || modelName} onChange={(event) => requestModelChange(event.target.value)} disabled={models.length === 0 || loading}>
            {models.length === 0 ? <option value="">{tx("暂无聊天模型")}</option> : null}
            {models.map((model) => {
              const routeCount = canViewRoutes ? activeRouteCount(model.name, data) : 0;
              return (
                <option key={model.name} value={model.name}>
                  {!canViewRoutes ? model.name : `${model.name} · ${countWithUnit(routeCount, "条路由", "route", "件のルート")}`}
                </option>
              );
            })}
          </Select>
        </label>

        <div className="playground-config-body">
          <h2>{tx("模型配置")}</h2>
          <label className="playground-field">
            <span>{tx("选择 API Key")}</span>
            <Select value={apiKeyID} onChange={(event) => setAPIKeyID(event.target.value)} disabled={keys.length === 0 || loading}>
              {keys.length === 0 ? <option value="">{tx("暂无可用 API Key")}</option> : null}
              {keys.map((key) => <option key={key.id} value={key.id}>{`${key.name} · ${key.key_prefix}…${key.key_suffix}`}</option>)}
            </Select>
          </label>
          {keys.length === 0 ? (
            <div className="playground-key-empty" role="note">
              <span className="playground-key-empty-icon" aria-hidden="true"><KeyRound size={17} strokeWidth={2} /></span>
              <div className="playground-key-empty-copy">
                <strong>{tx("还没有可用的 API Key")}</strong>
                <p>{tx("请先创建 API Key 才能使用模型演练场，演练产生的用量将计入所选 Key。")}</p>
              </div>
              {onCreateKey ? (
                <Button variant="primary" size="md" type="button" className="playground-key-empty-action" onClick={onCreateKey}>
                  <span>{tx("去创建 API Key")}</span>
                  <ArrowRight size={15} aria-hidden="true" />
                </Button>
              ) : null}
            </div>
          ) : (
            <p className="playground-key-hint">{tx("演练产生的用量和费用将计入所选 API Key。")}</p>
          )}
          <label className="playground-field">
            <span>{tx("系统提示")}</span>
            <Textarea value={systemPrompt} onChange={(event) => setSystemPrompt(event.target.value)} disabled={loading} />
          </label>
          <PlaygroundConfigSlider label="max_tokens" value={maxTokens} onChange={setMaxTokens} min={maxTokenMinimum} max={maxTokenLimit} step={maxTokenStep} />
          {supports("temperature") ? <PlaygroundConfigSlider label="temperature" value={temperature} onChange={setTemperature} min={0} max={2} step={0.1} /> : null}
          {supportsReasoningEffort ? (
            <label className="playground-field">
              <span>{tx("推理强度")}</span>
              <Select value={reasoningEffort} onChange={(event) => setReasoningEffort(event.target.value)}>
                <option value="">{tx("模型默认")}</option>
                {reasoningEfforts.map((effort) => <option key={effort} value={effort}>{effort}</option>)}
              </Select>
            </label>
          ) : null}
          {supports("response_format") ? (
            <label className="playground-field">
              <span>{tx("响应格式")}</span>
              <Select value={responseFormat} onChange={(event) => setResponseFormat(event.target.value)}>
                <option value="text">text</option>
                <option value="json_object">json_object</option>
              </Select>
            </label>
          ) : null}
          {advancedParameterCount > 0 ? (
            <details open className="playground-advanced">
              <summary>{tx("高级参数")} · {advancedParameterCount}</summary>
              <div>
                {supports("top_p") ? <PlaygroundConfigSlider label="top_p" value={topP} onChange={setTopP} min={0} max={1} step={0.01} /> : null}
                {supports("presence_penalty") ? <PlaygroundConfigSlider label="presence_penalty" value={presencePenalty} onChange={setPresencePenalty} min={-2} max={2} step={0.1} /> : null}
                {supports("frequency_penalty") ? <PlaygroundConfigSlider label="frequency_penalty" value={frequencyPenalty} onChange={setFrequencyPenalty} min={-2} max={2} step={0.1} /> : null}
                {supports("min_p") ? <PlaygroundConfigSlider label="min_p" value={minP} onChange={setMinP} min={0} max={1} step={0.01} /> : null}
                {supports("top_k") ? <PlaygroundConfigSlider label="top_k" value={topK} onChange={setTopK} min={0} max={100} step={1} /> : null}
              </div>
            </details>
          ) : null}
          <div className="playground-capability-note">
            <strong>{tx("参数来源")}</strong>
            <span>{supportedParameters.size > 0 ? Array.from(supportedParameters).join(" · ") : tx("模型未声明可选参数，仅发送基础参数")}</span>
          </div>
        </div>
      </aside>

      <section className="playground-main" aria-label={tx("模型演练对话")}>
        <div className="playground-model-bar">
          <div className="playground-model-title">
            <UnstyledButton type="button" className="playground-copy-model" title={tx("复制模型名")} onClick={() => void copyText(modelName)}>
              <strong>{modelName || tx("选择模型")}</strong>
              <Copy size={13} />
            </UnstyledButton>
            <span>
              {contextWindow ? `${formatPlaygroundInteger(contextWindow)} ${tx("上下文")}` : `${tx("上下文")} -`}
              <em />{formatPlaygroundUSD(inputPrice)}/Mt {tx("输入")}<em />{formatPlaygroundUSD(outputPrice)}/Mt {tx("输出")}
              {canViewRoutes ? <><em />{countWithUnit(selectedModelRouteCount, "条启用路由", "active route", "件の有効ルート")}</> : null}
            </span>
          </div>
          <div className="playground-actions">
            <Button size="sm" className={showModelDetails ? "secondary-button compact active" : "secondary-button compact"} onClick={() => setShowModelDetails((value) => !value)}>
              <Sparkles size={14} />{tx("模型详情")}
            </Button>
            <Button size="sm" className={showCode ? "secondary-button compact active" : "secondary-button compact"} onClick={() => setShowCode((value) => !value)}>
              <Code2 size={14} />{tx("查看代码")}
            </Button>
            <Button size="sm" className="secondary-button compact" onClick={exportSession} disabled={turns.length === 0}>
              <Download size={14} />{tx("导出演练")}
            </Button>
            <Button size="sm" className="secondary-button compact" onClick={clearHistory} disabled={turns.length === 0}>
              {tx("清空历史")}
            </Button>
          </div>
        </div>

        {pendingModelName ? (
          <div className="playground-model-change">
            <span>{tx("切换模型会改变后续请求的路由与参数能力。")}</span>
            <Button variant="primary" size="sm" type="button" className="primary-button compact" onClick={() => applyModelChange(false)}>{tx("新建会话并切换")}</Button>
            <Button variant="secondary" size="sm"
              type="button"
              className="secondary-button compact"
              onClick={() => applyModelChange(true)}
              disabled={hasConversationImages && !modelSupportsPlaygroundImages(models.find((model) => model.name === pendingModelName))}
              title={hasConversationImages ? tx("包含图片的上下文只能由视觉模型继续。") : undefined}
            >{tx("保留上下文继续")}</Button>
            <Button variant="ghost" size="sm" type="button" className="text-button" onClick={() => setPendingModelName("")}>{tx("取消")}</Button>
          </div>
        ) : null}

        {showModelDetails ? (
          <div className="playground-detail-strip">
            <DetailField label={tx("类型")} value={selectedModel ? modelCategoryLabel(modelCategory(selectedModel, data), data) : "-"} />
            <DetailField label={tx("能力")} value={selectedModel?.modality || "chat"} />
            <DetailField label={tx("图片输入")} value={supportsImages ? tx("支持") : tx("不支持")} />
            <DetailField label={tx("上下文")} value={contextWindow ? formatPlaygroundInteger(contextWindow) : "-"} />
            <DetailField label={tx("最近路由")} value={routeHasDetails(lastResult) ? `${lastResult?.route?.provider_name || lastResult?.route?.provider_id} / ${lastResult?.route?.provider_model}` : tx("仅授权角色可见")} />
          </div>
        ) : null}

        {showCode ? <div className="playground-code-drawer"><PlaygroundAPIExamples baseURL={api.baseURL} modelName={modelName || "gpt-4.1-mini"} supportsImages={supportsImages} /></div> : null}
        {error ? <Alert className="playground-error">{error}</Alert> : null}

        <div className="playground-chat" ref={chatRef} onScroll={handleChatScroll}>
          {turns.length === 0 ? (
            <div className="playground-empty">
              <Sparkles size={22} />
              <strong>{tx("诊断")} {modelName || tx("当前模型")}</strong>
              <span>{models.length === 0 ? tx("当前没有可演练模型。请先启用模型路由。") : tx("每轮记录流式性能、完整上下文用量和路由尝试")}</span>
            </div>
          ) : turns.map((turn, turnIndex) => {
            const candidate = selectedCandidate(turn);
            if (!candidate) return null;
            return (
              <div className="playground-turn" key={turn.id}>
                <div className="playground-message user">
                  <span>{tx("用户")} · {formatClock(turn.userCreatedAt)}</span>
                  {turn.userImages.length > 0 ? (
                    <div className="playground-message-images">
                      {turn.userImages.map((image) => <img alt={image.name} key={image.id} src={image.dataURL} />)}
                    </div>
                  ) : null}
                  {turn.userContent ? <p>{turn.userContent}</p> : <p className="playground-image-only">{tx("仅图片")}</p>}
                </div>
                <div className="playground-candidate-head">
                  <span>{tx("助手")} · {candidate.model} · {formatClock(candidate.startedAt)}</span>
                  <div>
                    {turn.candidates.length > 1 ? turn.candidates.map((item, index) => (
                      <UnstyledButton type="button" className={item.id === turn.selectedCandidateID ? "active" : ""} key={item.id} onClick={() => selectCandidate(turn.id, item.id)} disabled={loading}>
                        {formatPlaygroundInteger(index + 1)}
                      </UnstyledButton>
                    )) : null}
                    <Button variant="secondary" size="sm" type="button" onClick={() => rerunTurn(turn.id)} disabled={loading || !apiKeyID || walletBlocked} title={tx("从这一轮重新生成，并移除后续分支")}>
                      <RotateCcw size={13} />{tx("重跑")}
                    </Button>
                  </div>
                </div>
                <PlaygroundCandidateCard candidate={candidate} nowMS={nowMS} canViewRoutes={canViewRoutes} turnIndex={turnIndex} />
              </div>
            );
          })}
        </div>

        {showNewContent ? (
          <Button variant="secondary" size="md" type="button" className="playground-new-content" onClick={scrollToLatest}>
            <ArrowDown size={14} />{tx("查看新内容")}
          </Button>
        ) : null}

        <form className="playground-composer" onSubmit={sendMessage}>
          {images.length > 0 ? (
            <div className="playground-image-previews">
              {images.map((image) => (
                <div className="playground-image-preview" key={image.id}>
                  <img alt={image.name} src={image.dataURL} />
                  <span><strong>{image.name}</strong><small>{formatBytes(image.sizeBytes)}</small></span>
                  <UnstyledButton type="button" onClick={() => updateImages((current) => current.filter((item) => item.id !== image.id))} title={tx("移除图片")}><X size={13} /></UnstyledButton>
                </div>
              ))}
            </div>
          ) : null}
          <label className="field playground-message-field">
            <span>{tx("消息")}</span>
            <Textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (!shouldSendOnKeyDown(event, sendMode)) return;
                event.preventDefault();
                if (!event.repeat) sendMessage();
              }}
              placeholder={tx("输入用于诊断模型的消息...")}
              disabled={loading || models.length === 0 || keys.length === 0}
            />
          </label>
          {personal && <div className="playground-wallet" aria-live="polite">
            {walletError ? <><span>{tx("暂时无法读取余额")}</span><Button variant="secondary" size="sm" type="button" className="secondary-button compact" onClick={() => void refreshWallet()}>{tx("重试")}</Button></> : null}
            {prepaid && <><span>{tx("可用余额")} {formatWalletMicros(wallet.available_micros)}</span><span>{tx("演练场按实际用量扣费")}</span></>}
            {prepaid && (walletBlocked || walletRejected) && <><span role="status">{walletRejected ? tx("当前余额不足以发送这条消息") : tx("余额不足，请充值后继续")}</span><Button variant="secondary" size="sm" type="button" className="secondary-button compact" onClick={onRecharge}>{tx("去充值")}</Button></>}
          </div>}
          <div className="playground-composer-actions">
            <div className="playground-composer-tools">
              <input
                ref={imageInputRef}
                type="file"
                accept={playgroundImageMIMETypes.join(",")}
                multiple
                hidden
                disabled={imageUploadPending}
                onChange={(event) => {
                  const selected = event.currentTarget.files ? Array.from(event.currentTarget.files) : [];
                  event.currentTarget.value = "";
                  void addImages(selected);
                }}
              />
              <UnstyledButton
                type="button"
                className="playground-image-button"
                disabled={loading || imageUploadPending || models.length === 0 || !supportsImages || images.length >= playgroundMaxImagesPerMessage}
                onClick={() => imageInputRef.current?.click()}
                title={supportsImages ? tx("上传图片") : tx("当前模型未声明图片输入能力。")}
              ><ImagePlus size={17} /></UnstyledButton>
              <span className="playground-ephemeral">{supportsImages ? tx("支持图片输入，会话仅保存在当前页面") : tx("当前模型仅支持文本输入")}</span>
            </div>
            <div className="playground-foot">
              {lastResult?.request_id ? <span>{lastResult.request_id}</span> : null}
              {hasPlaygroundUsage(lastResult?.usage) ? <span>{tx("输入")} {formatPlaygroundInteger(lastResult?.usage?.prompt_tokens ?? 0)} · {tx("输出")} {formatPlaygroundInteger(lastResult?.usage?.completion_tokens ?? 0)}</span> : null}
              <PlaygroundSendModeMenu mode={sendMode} onChange={setSendMode} />
            </div>
            {loading ? (
              <Button className="playground-stop-button" variant="danger" onClick={() => activeRequestRef.current?.abort()} title={tx("停止生成")}><Square size={16} /></Button>
            ) : (
              <Button className="playground-send-button" variant="primary" disabled={walletBlocked || imageUploadPending || (!draft.trim() && images.length === 0) || models.length === 0 || !apiKeyID} type="submit" title={tx("发送")}><Send size={18} /></Button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}

function PlaygroundCandidateCard({ candidate, nowMS, canViewRoutes, turnIndex }: { candidate: PlaygroundCandidate; nowMS: number; canViewRoutes: boolean; turnIndex: number }) {
  const payload = candidate.result;
  const timing = payload?.timing;
  const usage = payload?.usage;
  const isStreaming = candidate.status === "streaming";
  const elapsedMS = Math.max(0, nowMS - candidate.localStartedMS);
  const rate = timing?.output_tokens_per_second ?? timing?.end_to_end_tokens_per_second;
  const usageKnown = hasPlaygroundUsage(usage);
  const modeLabel = (timing?.mode ?? candidate.mode) === "buffered" ? tx("非流式 · 缓冲返回") : tx("流式");
  const statusLabel = candidate.blocked ? tx("已阻断") : candidate.status === "cancelled" ? tx("已取消") : candidate.status === "failed" ? tx("失败") : tx("已完成");
  return (
    <div className={`playground-message assistant ${candidate.status}`}>
      <p>{candidate.content || candidate.error || (isStreaming ? tx("等待模型返回...") : tx("没有可展示内容"))}</p>
      {isStreaming ? (
        <div className="playground-live-metrics">
          <span className="playground-live-dot" />
          <strong>{candidate.mode === "buffered" ? tx("等待非流式上游完整响应") : tx("正在生成")}</strong>
          <span>{formatDuration(elapsedMS)}</span>
          {candidate.liveTTFTMS !== undefined && candidate.mode !== "buffered" ? <span>TTFT {formatDuration(candidate.liveTTFTMS)}</span> : null}
        </div>
      ) : (
        <>
          <div className={`playground-metric-summary ${candidate.status}`}>
            <span>{candidate.status === "completed" ? modeLabel : statusLabel}</span>
            {timing?.mode === "buffered" ? <span>TTFT {tx("不适用")}</span> : timing?.ttft_ms !== undefined ? <span>TTFT {formatDuration(timing.ttft_ms)}</span> : null}
            {rate !== undefined ? <span>{formatRate(rate)}</span> : null}
            {timing ? <span>{tx("总耗时")} {formatDuration(timing.total_ms)}</span> : null}
          </div>
          {usage || timing ? (
            <div className="playground-usage-summary">
              {usageKnown ? (
                <>
                  <span>{tx("输入")} {formatPlaygroundInteger(usage?.prompt_tokens)}</span>
                  <span>{tx("输出")} {formatPlaygroundInteger(usage?.completion_tokens)}</span>
                  <span>{tx("估算")} {formatPlaygroundUSD(usage?.estimated_cost_usd)}</span>
                </>
              ) : <span>{tx("用量不可用")}</span>}
              {timing?.completed_at ? <span>{formatClock(timing.completed_at)}</span> : null}
            </div>
          ) : null}
          {payload?.wallet?.status === "settled" && <p>{tx("本次扣费")} {formatWalletMicros(payload.wallet.charged_micros)}</p>}
          {payload?.wallet?.status === "pending_review" && <p>{tx("本次扣费待结算")}</p>}
          {payload ? <PlaygroundDiagnostics payload={payload} canViewRoutes={canViewRoutes} turnIndex={turnIndex} /> : null}
        </>
      )}
    </div>
  );
}

function PlaygroundDiagnostics({ payload, canViewRoutes, turnIndex }: { payload: PlaygroundChatPayload; canViewRoutes: boolean; turnIndex: number }) {
  const timing = payload.timing;
  const usage = payload.usage;
  const usageKnown = hasPlaygroundUsage(usage);
  const route = payload.route;
  return (
    <details open className="playground-diagnostics">
      <summary>{tx("诊断详情")}</summary>
      <div className="playground-diagnostics-body">
        <div className="playground-diagnostic-grid">
          <DetailField label="Request ID" value={payload.request_id || "-"} />
          <DetailField label={tx("轮次")} value={formatPlaygroundInteger(turnIndex + 1)} />
          <DetailField label={tx("开始时间")} value={formatDateTime(timing?.started_at)} />
          <DetailField label={tx("完成时间")} value={formatDateTime(timing?.completed_at)} />
          <DetailField label="TTFT" value={timing?.mode === "buffered" ? tx("不适用（上游非流式）") : formatDuration(timing?.ttft_ms)} />
          <DetailField label={tx("生成耗时")} value={formatDuration(timing?.generation_ms)} />
          <DetailField label={tx("总耗时")} value={formatDuration(timing?.total_ms)} />
          <DetailField label={tx("吞吐")} value={formatRate(timing?.output_tokens_per_second ?? timing?.end_to_end_tokens_per_second)} />
          <DetailField label={tx("输入 Tokens")} value={usageKnown ? formatPlaygroundInteger(usage?.prompt_tokens) : tx("不适用")} />
          <DetailField label={tx("缓存输入 Tokens")} value={usageKnown ? formatPlaygroundInteger(usage?.cached_input_tokens) : tx("不适用")} />
          <DetailField label={tx("输出 Tokens")} value={usageKnown ? formatPlaygroundInteger(usage?.completion_tokens) : tx("不适用")} />
          <DetailField label={tx("估算成本")} value={usageKnown ? formatPlaygroundUSD(usage?.estimated_cost_usd) : tx("不适用")} />
        </div>
        {canViewRoutes && routeHasDetails(payload) ? (
          <section className="playground-route-diagnostics">
            <h4>{tx("路由结果")}</h4>
            <div className="playground-route-summary">
              <strong>{route?.provider_name || route?.provider_id}</strong>
              <span>{route?.resource_name || route?.resource_id || tx("默认资源")}</span>
              <span>{route?.provider_model}</span>
              <span>{routeStrategyLabel(route?.strategy)}</span>
              {route?.transport ? <span>{route.transport}</span> : null}
              {route?.upstream_request_id ? <span>{route.upstream_request_id}</span> : null}
            </div>
            <PlaygroundAttemptTimeline attempts={payload.attempts ?? []} />
          </section>
        ) : null}
        <div className="playground-payload-grid">
          <section><h4>{tx("实际响应")}</h4><pre>{prettyJSON(payload.response)}</pre></section>
        </div>
      </div>
    </details>
  );
}

function PlaygroundAttemptTimeline({ attempts }: { attempts: PlaygroundRouteAttempt[] }) {
  if (attempts.length === 0) return null;
  return (
    <div className="playground-attempts">
      {attempts.map((attempt, index) => {
        const usageKnown = hasPlaygroundUsage(attempt.usage);
        return (
          <div className={attempt.status >= 200 && attempt.status < 300 ? "success" : "failed"} key={`${attempt.route?.route_id || "attempt"}-${index}`}>
            <span>{formatPlaygroundInteger(index + 1)}</span>
            <strong>{attempt.route?.provider_name || attempt.route?.provider_id || tx("已隐藏路由")}</strong>
            <em>{attempt.invoked ? tx("已调用") : tx("未调用")}</em>
            <small>{attempt.status || "-"}{attempt.upstream_status ? ` / ${tx("上游")} ${attempt.upstream_status}` : ""} · {formatDuration(attempt.latency_ms)}</small>
            {usageKnown ? (
              <small className="playground-attempt-usage">
                {tx("输入")} {formatPlaygroundInteger(attempt.usage?.prompt_tokens)} · {tx("输出")} {formatPlaygroundInteger(attempt.usage?.completion_tokens)} · {tx("估算")} {formatPlaygroundUSD(attempt.usage?.estimated_cost_usd)}
              </small>
            ) : null}
            {attempt.error ? <p>{attempt.code || tx("错误")} · {attempt.error}</p> : null}
          </div>
        );
      })}
    </div>
  );
}

export function PlaygroundConfigSlider({ label, value, onChange, min, max, step }: { label: string; value: string; onChange: (value: string) => void; min: number; max: number; step: number }) {
  const numeric = Number(value);
  const rangeValue = Number.isFinite(numeric) ? Math.min(max, Math.max(min, numeric)) : min;
  return (
    <div className="playground-slider">
      <div><span>{label}</span><Input aria-label={label} type="number" value={value} min={min} max={max} step={step} onChange={(event) => onChange(event.target.value)} /></div>
      <input aria-label={label} type="range" value={rangeValue} min={min} max={max} step={step} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

export function PlaygroundAPIExamples({ baseURL, modelName, supportsImages = false }: { baseURL: string; modelName: string; supportsImages?: boolean }) {
  const [language, setLanguage] = useState<ApiExampleLanguage>("python");
  const [copied, setCopied] = useState(false);
  const examples = useMemo(() => apiExampleScripts(baseURL, modelName, supportsImages), [baseURL, modelName, supportsImages]);
  const current = examples[language];
  async function copyCurrent() {
    const success = await copyText(current);
    setCopied(success);
    if (success) window.setTimeout(() => setCopied(false), 1400);
  }
  return (
    <section className="api-example-panel">
      <div className="api-example-header">
        <div><strong>{tx("API 使用")}</strong><span>{tx("使用以下代码示例集成 TokenStation 模型接口")}</span></div>
        <UnstyledButton className="icon-button subtle" onClick={() => void copyCurrent()} type="button" title={tx("复制代码")}>{copied ? <Check size={15} /> : <Copy size={15} />}</UnstyledButton>
      </div>
      <FilterBar>
        <Select aria-label={tx("API 调用语言")} value={language} onChange={event => { setLanguage(event.target.value as ApiExampleLanguage); setCopied(false); }}>
          {apiExampleLanguages.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
        </Select>
      </FilterBar>
      <div className="api-example-meta"><span>Chat Completions</span><em>{modelName || tx("未选择模型")}</em></div>
      <pre className="api-code-block"><code>{current}</code></pre>
    </section>
  );
}
