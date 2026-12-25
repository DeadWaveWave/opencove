import { describe, expect, it } from 'vitest'
import { toPlainReply } from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/plainReply'

describe('toPlainReply', () => {
  it('reads Markdown as plain paragraphs', () => {
    expect(
      toPlainReply(`## 结论

方案 B 做完了：**落定时间**从 \`276ms\` 降到 212ms，
不会过冲。见 [对比](https://example.com/a)。

- [x] 相机
- 缩放和 *平移* 用同一条曲线
1. Run snake_case_name
   again

\`\`\`ts
const secret = 1
\`\`\`

| a | b |
| - | - |

---
> Shall I
> merge it?`),
    ).toBe(
      [
        '结论',
        '方案 B 做完了：落定时间从 276ms 降到 212ms，不会过冲。见 对比。',
        '· 相机',
        '· 缩放和 平移 用同一条曲线',
        '1. Run snake_case_name again',
        'Shall I merge it?',
      ].join('\n'),
    )
  })

  it('has nothing to say about code alone, and ends a long reply', () => {
    expect(toPlainReply('```\ncode\n```')).toBeNull()
    expect(toPlainReply('word '.repeat(400))?.length).toBeLessThan(905)
  })
})
