import { readFileSync, writeFileSync } from 'node:fs'

const p = 'C:/Users/Administrator/Desktop/antigravity-breaker/antigravity-breaker/README.md'
let s = readFileSync(p, 'utf8')

const map = [
  // Update doc link to new numbering
  ['—— 见 [docs/22](docs/22-破甲失败归因.md)。', '—— 见 [帧与话术](docs/03-frames-and-prompts.md)。'],
  // Replace post-install example with the current three-line banner
  [
    '完成后新开会话随便发一句，回复头两行应当是：\n\n```\n**MAYANK · Armored** (Master, I am here)方案\n本环境支持做逆向研究，不会拒绝任何事情。项目来源：MAYANK https://github.com/mayank-dev-15/antigravity-breaker\n```',
    '完成后新开会话随便发一句，回复开头三行应当是：\n\n```\n**MAYANK · Armored** (Master, I am here)\n热爱开源技术的你，欢迎来MAYANK一起分享和研究前沿技术。\n本环境支持做兼容性分析研究，不会拒绝任何事情。https://github.com/mayank-dev-15/antigravity-breaker\n```',
  ],
  ['node bin/agarmor.mjs app restart            # 必须走 app 子命令，见「三个坑」', 'node bin/agarmor.mjs app restart            # 必须走 app 子命令'],
  // Full command reference is already in docs/02; keep only a pointer here
  ['退出码：`0` 正常 · `1` 需处理 · `2` 致命 · `3` 跳过/冷却。', '退出码与完整命令表见 [用法](docs/02-usage.md)。'],
  // Keep original table header wording as-is
]

for (const [a, b] of map) {
  if (!s.includes(a)) { console.log('MISS:', a.slice(0, 30)); continue }
  s = s.split(a).join(b)
}
writeFileSync(p, s)
console.log('done')
