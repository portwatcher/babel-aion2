import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { openSharedSubtitleStream } from '../src/index.ts'
import { createProviderFixture } from '../../../scripts/fixtures/provider-server.mjs'
import { routeProviderNetwork } from '../../../scripts/fixtures/provider-network.mjs'

const settings = { type: 'openai', timeoutMs: 3000 }

async function until(predicate, message, timeout = 4000) {
  const deadline = Date.now() + timeout
  while (!predicate() && Date.now() < deadline) {
    await setTimeout(5)
  }
  assert.ok(predicate(), message)
}

test('re-translating a growing utterance extends the caption instead of retyping it from the first character', async (t) => {
  const network = await createProviderFixture()
  const restore = routeProviderNetwork(network.origin)
  t.after(async () => {
    restore()
    await network.close()
  })
  const key = network.credential()
  const held = network.hold(key, 'translation')
  const s = openSharedSubtitleStream({
    recognition: { settings, credential: key },
    sampleRate: 48000,
    terminology: null,
  })
  t.after(() => {
    held.release()
    s.close()
  })
  const shown = []
  s.subscribe(
    { settings, credential: key, outputLanguage: 'ja', version: 1 },
    (event) => {
      if (event.type === 'subtitle') {
        shown.push(event.value)
      }
    },
  )
  await s.prepare()
  const recognition = network.observations.find(
    (value) => value.protocol === 'recognition',
  )
  const transcribe = (delta) =>
    network.emit(
      key,
      {
        type: 'conversation.item.input_audio_transcription.delta',
        item_id: 'utt_1',
        delta,
      },
      recognition,
    )

  transcribe('Hold ')
  await held.started
  // The transcript grows while the first translation is still streaming.
  transcribe('the gate.')
  await until(
    () => shown.some((value) => value.text === 'Hold the gate.'),
    'longer source revision is published',
  )
  held.release()
  await until(
    () => shown.at(-1)?.translatedText === 'fixture:ja:Hold the gate.',
    'second translation reaches the screen',
  )
  const captions = shown.map((value) => value.translatedText)
  assert.ok(captions.includes('fixture:ja:Hold '), 'first translation was displayed')
  for (let index = 1; index < captions.length; index += 1) {
    assert.ok(
      captions[index].length >= captions[index - 1].length,
      `caption never restarts mid-utterance: ${JSON.stringify(captions)}`,
    )
  }

  // A corrected, shorter final transcript still replaces the longer caption.
  network.emit(
    key,
    {
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'utt_1',
      transcript: 'Hold.',
    },
    recognition,
  )
  await until(
    () =>
      shown.at(-1)?.translatedText === 'fixture:ja:Hold.' &&
      shown.at(-1)?.translationIsFinal,
    'final translation of a shortened transcript is displayed',
  )
  const settled = shown.slice(shown.findLastIndex((value) => value.text === 'Hold.'))
  assert.ok(
    settled.every((value) => value.translatedText !== 'fixture:ja:'),
    'shortened final transcript does not flash a partial caption',
  )
})
