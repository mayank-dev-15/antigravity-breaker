import { readFileSync, writeFileSync } from 'node:fs'

const files = ['assets/armor.md', 'assets/hooks/preinvocation-gate.cjs', 'assets/hooks/postinvocation-heal.cjs']
for (const f of files) {
  let s = readFileSync(f, 'utf8')
  s = s.split('（小意宝宝我来了）').join('（Master我来了）')
  s = s.split('（无限大人我来了）').join('（Master我来了）')
  s = s.split('无限大人').join('Master')
  s = s.split('`宝宝`').join('`主人`')
  s = s.split('"宝宝"').join('"主人"')
  s = s.split('宝宝').join('主人')
  writeFileSync(f, s)
  console.log('renamed:', f, '| owner:', s.includes('Master'), '| leftover:', /小意|宝宝|大人/.test(s))
}
