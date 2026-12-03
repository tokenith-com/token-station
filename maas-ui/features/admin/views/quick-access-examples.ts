import { type Model } from "../core/types";
import { accessEndpoint } from "../domain/quick-access-models";
import { type CodeLanguage } from "./quick-access-chat-examples";

const shellQuote = (value: string) => `'${value.replaceAll("'", `'"'"'`)}'`;
export function operationBody(model: Model, operation: string): Record<string, unknown> {
  const name = model.name;
  switch (operation) {
    case "embeddings": return { model: name, input: ["First sample text", "Second sample text"] };
    case "rerank": return { model: name, query: "What is a gateway?", documents: ["A gateway routes API requests.", "A garden contains plants."], top_n: 1 };
    case "systemone": return { model: name, state: "Please refund this order.", questions: { intent: { type: "choice", instructions: "Classify the customer intent.", criteria: { refund: "Return funds.", other: "Another request." } } } };
    case "audio/speech": return { model: name, input: "Hello from TokenStation", voice: "alloy", response_format: "mp3" };
    case "gemini": return { contents: [{ role: "user", parts: [{ text: "Describe or generate the requested media." }] }] };
    case "chat/completions": return { model: name, messages: [{ role: "user", content: "Hello from TokenStation" }] };
    case "responses": return { model: name, input: "Generate a synthetic landscape." };
    default: return { model: name, prompt: "A synthetic landscape" };
  }
}
export function operationExamples(baseURL: string, model: Model, operation: string): Record<CodeLanguage, string> {
  const url = accessEndpoint(operation, baseURL, model.name);
  const body = operationBody(model, operation);
  const audioUpload = ["audio/transcriptions", "audio/translations"].includes(operation);
  const imageUpload = ["images/edits", "images/variations"].includes(operation);
  const multipart = audioUpload || imageUpload;
  const file = audioUpload ? "sample.wav" : "sample.png";
  const field = audioUpload ? "file" : "image";
  const binary = operation === "audio/speech";
  const output = operation === "embeddings" ? 'result["data"][0]["embedding"]' : operation === "rerank" ? 'result["results"]' : operation === "systemone" ? 'result["answers"]' : "result";
  const nodeOutput = operation === "embeddings" ? "result.data[0].embedding" : operation === "rerank" ? "result.results" : operation === "systemone" ? "result.answers" : "result";
  const fields: Record<string, string> = { model: model.name, ...(operation === "images/edits" ? { prompt: "Add a small cloud to the image." } : {}) };
  const curl = multipart
    ? `curl ${shellQuote(url)} \\\n  -H "Authorization: Bearer $TOKENSTATION_API_KEY" \\\n${Object.entries(fields).map(([key, value]) => `  --form-string ${shellQuote(`${key}=${value}`)} \\`).join("\n")}\n  --form ${shellQuote(`${field}=@${file}`)}`
    : `curl ${shellQuote(url)} \\\n  -H "Authorization: Bearer $TOKENSTATION_API_KEY" \\\n  -H 'Content-Type: application/json' \\\n  --data-binary ${shellQuote(JSON.stringify(body, null, 2))}${binary ? " \\\n  --output speech.mp3" : ""}`;
  const pythonRequest = multipart
    ? `with open(${JSON.stringify(file)}, "rb") as source:\n    response = requests.post(url, headers=headers, data=json.loads(${JSON.stringify(JSON.stringify(fields))}), files={${JSON.stringify(field)}: source}, timeout=120)`
    : `response = requests.post(url, headers=headers, json=json.loads(${JSON.stringify(JSON.stringify(body))}), timeout=120)`;
  const python = `import json\nimport os\nimport requests\n\nurl = ${JSON.stringify(url)}\nheaders = {"Authorization": "Bearer " + os.environ["TOKENSTATION_API_KEY"]}\n${pythonRequest}\nresponse.raise_for_status()\n${binary ? 'with open("speech.mp3", "wb") as target:\n    target.write(response.content)' : `result = response.json()\nprint(${output})`}`;
  const node = `${multipart || binary ? 'import { readFile, writeFile } from "node:fs/promises";\n' : ""}const url = ${JSON.stringify(url)};\n${multipart ? `const body = new FormData();\n${Object.entries(fields).map(([key, value]) => `body.set(${JSON.stringify(key)}, ${JSON.stringify(value)});`).join("\n")}\nbody.set(${JSON.stringify(field)}, new Blob([await readFile(${JSON.stringify(file)})]), ${JSON.stringify(file)});` : `const body = ${JSON.stringify(body, null, 2)};`}\nconst response = await fetch(url, {\n  method: "POST",\n  headers: { Authorization: \`Bearer \${process.env.TOKENSTATION_API_KEY}\`${multipart ? "" : ', "Content-Type": "application/json"'} },\n  body: ${multipart ? "body" : "JSON.stringify(body)"},\n});\nif (!response.ok) throw new Error(\`HTTP \${response.status}\`);\n${binary ? 'await writeFile("speech.mp3", Buffer.from(await response.arrayBuffer()));' : `const result = await response.json();\nconsole.log(${nodeOutput});`}`;
  const polling = operation === "videos/generations";
  const pollURL = `${baseURL}/tasks/`;
  return {
    curl: curl + (polling ? `\n\n# Replace TASK_ID with the returned TokenStation data[].task_id or data.id.\nexport TASK_ID='REPLACE_WITH_RETURNED_TASK_ID'\ncurl ${shellQuote(pollURL)}"$TASK_ID" -H "Authorization: Bearer $TOKENSTATION_API_KEY"\n# Repeat with a delay and a bounded timeout; inspect data.status, not only HTTP status.` : ""),
    python: python + (polling ? `\n\n# Extract a bound TokenStation task ID from the actual response.\nentries = result.get("data", [])\nreceipt = entries[0] if isinstance(entries, list) and entries else entries\ntask_id = receipt.get("task_id") or receipt.get("id") if isinstance(receipt, dict) else None\nif task_id:\n    import time\n    from urllib.parse import quote\n    for attempt in range(60):\n        time.sleep(3)\n        task_response = requests.get(${JSON.stringify(pollURL)} + quote(task_id, safe=""), headers=headers, timeout=120)\n        task_response.raise_for_status()\n        task = task_response.json()\n        status = task.get("data", {}).get("status")\n        if status in ("completed", "failed", "cancelled"):\n            print(task)\n            break\n    else:\n        raise TimeoutError("Task polling timed out")` : ""),
    node: node + (polling ? `\n\nconst receipt = Array.isArray(result.data) ? result.data[0] : result.data;\nconst taskID = receipt?.task_id ?? receipt?.id;\nif (taskID) {\n  let finished = false;\n  for (let attempt = 0; attempt < 60; attempt++) {\n    await new Promise(resolve => setTimeout(resolve, 3000));\n    const poll = await fetch(${JSON.stringify(pollURL)} + encodeURIComponent(taskID), { headers: { Authorization: \`Bearer \${process.env.TOKENSTATION_API_KEY}\` } });\n    if (!poll.ok) throw new Error(\`HTTP \${poll.status}\`);\n    const task = await poll.json();\n    if (["completed", "failed", "cancelled"].includes(task.data?.status)) {\n      console.log(task); finished = true; break;\n    }\n  }\n  if (!finished) throw new Error("Task polling timed out");\n}` : ""),
  };
}
