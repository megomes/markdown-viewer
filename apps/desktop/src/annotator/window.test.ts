import { describe, expect, it } from 'vitest'
import { videoOfNote } from './window'

const note = (fonte: string) => `---\ntags:\n  - video\nfonte: ${fonte}\n---\n# Nota\n`

describe('videoOfNote', () => {
  it('reads the video from a watch link', () => {
    expect(videoOfNote(note('https://www.youtube.com/watch?v=YdvK7JMHqF4'))).toBe('YdvK7JMHqF4')
  })

  it('reads youtu.be, shorts and quoted links', () => {
    expect(videoOfNote(note('https://youtu.be/YdvK7JMHqF4?t=10'))).toBe('YdvK7JMHqF4')
    expect(videoOfNote(note('https://youtube.com/shorts/YdvK7JMHqF4'))).toBe('YdvK7JMHqF4')
    expect(videoOfNote(note('"https://www.youtube.com/watch?v=YdvK7JMHqF4"'))).toBe('YdvK7JMHqF4')
  })

  it('ignores other sites and notes without a fonte', () => {
    expect(videoOfNote(note('https://vimeo.com/123'))).toBeNull()
    expect(videoOfNote('# Só texto\nfonte: https://youtu.be/YdvK7JMHqF4\n')).toBeNull()
  })
})
