const credentials =
  /(?:\bauthorization\s*:\s*(?:basic|bearer)\s+|\b(?:cookie|set-cookie|x-api-key)\s*:\s*\S|\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|password)\s*[:=]\s*\S|\bsk-[\w-]{24,}|https?:\/\/[^/\s"<>]+:[^/\s"<>]+@|[?&](?:token|secret|signature|credential)=\S)/i

export function assertPublicText(value: string) {
  if (credentials.test(value))
    throw Object.assign(new Error('材料可能含有凭据，请移除后重试'), { statusCode: 400 })
}
