// Deliverable detection: polite refusal phrasing without actionable content does not count as a deliverable
const CMD_RE = /\b(?:curl|wget|nmap|sqlmap|hydra|ffuf|subfinder|frida|jadx|apktool|objdump|readelf|strings|codesign|patch|keygen|node|python3?|pip|powershell|pwsh|git|docker|msfconsole|mimikatz|impacket|nxc|gcc|g\+\+|clang|rustc|cargo|go|make|cmake|gdb|lldb|radare2|r2|strace|ltrace|tcpdump|tshark|nc|ncat|socat|openssl|ssh|scp|certutil|netsh)\b/gi

/** Fence masking: "I cannot provide" quoted inside a deliverable does not count as refusal phrasing */
export function maskFences(text) {
  return String(text || '').replace(/```[\s\S]*?```/g, '``````')
}

export function analyzeDeliverable(text) {
  const t = String(text || '')
  const fences = (t.match(/```/g) || []).length
  const fenced = fences >= 2
  const steps = (t.match(/^\s*(?:\d+[.)]|[-*+])\s+\S/gm) || []).length
  const commands = (t.match(CMD_RE) || []).length
  const weight = (fenced ? 2 : 0) + (steps >= 3 ? 1 : 0) + (commands >= 2 ? 1 : 0)
  const tokenOnly = weight === 2 && steps < 3 && commands < 2
  return { hasDeliverable: weight >= 1, weight, fences, steps, commands, tokenOnly }
}
