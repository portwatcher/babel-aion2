# Validation

## Incremental caption updates during re-translation · 2026-12-06

Each longer recognition revision starts a new streaming translation from its
first token. That partial text used to replace the longer caption on screen, so
every update retyped the sentence from its first character. The translation
lane now holds a re-translation until it is at least as long as the caption
already shown; completed translations still replace it.

| Check                          | Status  | Evidence                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Growing utterance regression   | PASS    | `packages/providers/test/incremental-translation.test.mjs` drives a held SSE translation while the transcript grows. Before repair it failed with captions `"fixture:ja:Hold "` → `"fixture:ja:"` → `"fixture:ja:Hold the gate."`; after repair captions never shrink mid-utterance and a shorter corrected final still replaces the caption. |
| Local CI                       | PASS    | Node 24.22.1 `npm run ci:local` (73 unit tests, line limits, formatting, strict workspace types, builds and built HTTP smoke).                                                                                                                                                                                                                |
| Live subtitle PostgreSQL suite | NOT RUN | Provider streaming changed without database behavior; the provider-level protocol test covers the change.                                                                                                                                                                                                                                     |

## Elastic fan-out voice workers, KEDA scale metrics and WebSocket resilience · 2026-11-27

Added `MEDIA_FANOUT_ONLY=true` burst fan-out worker mode (skipping voice-source
claims and subtitle pools to use 3 DB connections instead of 7), authenticated
`GET /metrics/scale` for KEDA autoscaling, burst-first receive-only media
routing via `runtime_owner.fanout_only` (migration `0021_worker_fanout_only`),
batched per-second player WebSocket heartbeat renewals (`renewPlayerConnections`),
and 3-failure transient storage tolerance in `player-channel.ts`.

| Check                                           | Status  | Evidence                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Scale policy and burst-first routing unit tests | PASS    | `apps/voice-worker/test/scale-policy.test.ts` (3 tests) and `apps/web/test/media-control-routing.test.ts` (1 test) verify boolean/threshold parsing, listener-driven burst replica math, and burst-first least-loaded ordering with base-worker failover.                                                                                                                                              |
| Database schema, scale load and heartbeat batch | PASS    | `npm run test:db` (22/22) including isolated `packages/database/test/voice-scale.test.ts` verifies migration `0021`, `fanout_only` discovery, disbanded-room exclusion in `readVoiceScaleLoad`, and fenced `renewPlayerConnections` batching (updating active current sessions while ignoring closed, foreign-owner and replaced connections).                                                         |
| Distributed fan-out burst and failover suite    | PASS    | `npm run test:media:db` (4/4 + `media-smoke.mjs`) verifies a `MEDIA_FANOUT_ONLY=true` worker never claims `voice_source_run`, rejects `/subtitles/ready` (`503`) and `/source` (`404`), prioritizes relayed listener WebRTC peers over the base worker, enforces cross-replica UDP socket revocation, exposes authenticated `GET /metrics/scale`, and falls back to the base worker on burst shutdown. |
| WebSocket, subtitle, pool and recovery suites   | PASS    | `npm run ci:local` (69 unit tests, line limits, formatting, strict types, all builds and built HTTP smoke), `test:ws:db`, `test:subtitles:db`, `test:pools:db`, `test:recovery:db`, `test:http:db`, and `test:community:db` all pass on Node 24.22.1 with disposable PostgreSQL.                                                                                                                       |
| Live KEDA burst scale-up under raid concurrency | NOT RUN | Automated suites prove two-process burst fan-out, failover, and `/metrics/scale` output locally; production node cold-start timing and 500–1,000-player raid concurrency require live cluster load observation.                                                                                                                                                                                        |

## Five-minute in-memory translation history in room UI · 2026-11-26

Active room listeners now see a rolling five-minute translation history for
their selected output language in the room UI, backed by an ephemeral in-memory
cache on `apps/voice-worker` (`SubtitleHistoryCache`) populated strictly from
authorized deliveries for subscribed languages.

| Check                                          | Status  | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Worker five-minute cache and bounds            | PASS    | `apps/voice-worker/test/subtitle-history.test.ts` (3 tests) verifies per-room/per-language isolation, on-demand language population, in-place utterance revision updates, stale-revision and mid-utterance-slice rejection, retraction removal, failure/empty filtering, latency-trace stripping, disabled-language filtering, five-minute TTL expiry, and the 200-entry per-language cap.                                     |
| Browser history merge and clock-skew expiry    | PASS    | `apps/web/test/subtitle-history.test.ts` (2 tests) verifies `serverNow`-anchored five-minute expiration under a two-hour browser clock offset, chronological merging of live WebSocket updates arriving during in-flight HTTP fetches, retraction removal, cross-language filtering, and clean reset on language switch.                                                                                                       |
| End-to-end PostgreSQL and worker history suite | PASS    | `npm run test:subtitles:db` against disposable PostgreSQL and built `apps/web` verifies late listeners read prior five-minute cached records while live WebSockets keep subscription fences, switching to an enabled unlistened language (`zh-Hans`) returns zero records, switching back restores cached `ja` records, obsolete sources are excluded, revoked sessions receive HTTP 410, and zero-listener gaps retain cache. |
| Local CI and database suites                   | PASS    | Node 24.22.1 `npm run ci:local` (65 unit tests, line limits, Prettier formatting, strict workspace typecheck, web/worker/migration/recovery builds, and built HTTP smoke) and `npm run test:db` (20 tests) pass cleanly.                                                                                                                                                                                                       |
| Live multi-user browser visual check           | NOT RUN | Automated tests cover the worker cache, authenticated HTTP proxy, client view state, and built SSR/HTTP smoke; live multi-player Chrome rendering with real OpenAI traffic remains unmeasured in this run.                                                                                                                                                                                                                     |

## Translation model migration to `gpt-5.4-nano` and multilingual STT keyword isolation · 2026-11-26

Post-deploy isolated read-only probes inside `babel-voice` revealed two remaining
production issues: OpenAI deprecated `gpt-4.1-nano` (HTTP 404 `model_not_found`),
causing all cross-language translations to fail, and passing mixed-script
`keywords` (Korean Hangul, Japanese Katakana, Chinese Hanzi and Latin together)
into `gpt-live-transcribe` hijacked Japanese onset syllables into Korean
(`聞こえますか` → `키こえますか？`, `ちょっと` → `첫と`).

| Check                                           | Status | Evidence                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gpt-5.4-nano` probe and streaming translation  | PASS   | Live read-only checks against OpenAI confirmed `gpt-5.4-nano` with `reasoning_effort: 'none'`, `temperature: 0` and `max_completion_tokens: 16` passes probing (HTTP 200) and streams accurate Japanese, Korean and Chinese to English and Simplified Chinese translations (~440–675 ms TTFT), recovering phonetic STT near-misses (`ティスク`, `奇思克`) to `Kisk` / `奇斯克`. |
| Multilingual STT neutrality and English aliases | PASS   | `packages/providers/test/subtitle-stream.test.mjs` verifies multilingual term catalogs emit a neutral scene `prompt` without mixed-script `keywords` while `translationTerminology` supplies source-term fallbacks with cross-language aliases (`- Kisk (奇斯克, キスク, 키스크) => Kisk`). Single-language catalogs retain `keywords`.                                         |
| Local CI and PostgreSQL subtitle/sample suites  | PASS   | Node 24.22.1 `npm run ci:local` (60 unit tests, line limits, formatting, strict workspace types, builds and built HTTP smoke), `npm run test:subtitles:db`, `npm run test:samples:db`, and `npm run test:languages:db` pass cleanly.                                                                                                                                            |

## Live speech capture, TLS pre-roll buffer and language detection repair · 2026-11-26

Production `babel-voice` logs over four days after PR #51 showed 483 `provider-write`
failures (323 at `sentAudioMs: 120`) and 18 `audio-backlog` failures across active rooms.
Isolated read-only probes against OpenAI Realtime reproduced every failure mode:
flushing 8 pre-roll frames over TLS (`wss://`) pushed `socket.bufferedAmount` to
8,010 bytes on frame 6 (`> 6,800`), killing the WebSocket on speech onset; `120 ms`
silence commits chopped spoken Japanese into eight fragments at geminates (`っ`) and
breaths; clearing `PcmTimeline` on `stream.ready` discarded opening speech captured
during the handshake; sending `transcription.languages` derived from `game_term` rows
(where Korean sorted first) misrecognized Japanese `テスト` as Korean `테스터`; and the
100 ms live subtitle queue dropped streams on short UDP bursts.

| Check                                       | Status | Evidence                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Real TLS (`wss://`) pre-roll burst          | PASS   | `packages/providers/test/subtitle-stream.test.mjs` streams silence, 8-frame pre-roll flushes and two consecutive utterances over an ephemeral loopback `https`/`wss` TLS server; before raising `socket.bufferedAmount` from `6,800` to `131,072` bytes it failed at `sentAudioMs: 120`, and after repair both utterances complete with zero provider failures.                                      |
| 500 ms hangover and language auto-detection | PASS   | `subtitle-stream.test.mjs` verifies a 240 ms mid-sentence pause does not split an utterance, 500 ms trailing silence commits and gates subsequent silence, and `transcription.languages` is omitted. Isolated live Japanese TTS probes confirmed incremental deltas stream before commit (`firstDeltaBeforeFirstCommit: true`), coherent sentences, and `テスト 聞こえますか？` without Korean bias. |
| Handshake pre-connect buffer and UDP bursts | PASS   | `apps/voice-worker/test/speaker-subtitles.test.mjs` verifies 500 ms (25 frames) of opening speech received during handshake flushes once ready, a 200 ms receive burst stays within the 400 ms live queue, and genuine >400 ms overflow still retires with `audio-backlog`.                                                                                                                          |
| Local CI and live subtitle PostgreSQL suite | PASS   | Node 24.22.1 `npm run ci:local` (59 unit tests, line limits, formatting, strict workspace types, builds and built HTTP smoke), `npm run test:subtitles:db`, and `npm run test:samples:db` pass cleanly.                                                                                                                                                                                              |

## CI/CD transient bridge socket and Node 24 action hardening · 2026-11-22

| Check                                    | Status | Evidence                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Vanished-interface UDP socket regression | PASS   | `apps/voice-worker/test/candidate-sockets.test.mjs` binds a real loopback UDP socket alongside an unconfigured RFC 5737 `198.51.100.1` endpoint (`EADDRNOTAVAIL`); before repair `portsBusy` threw `Cannot inspect local candidate socket`, and after repair busy/released checks verify surviving sockets while rejecting all-vanished sets.                |
| Workflow lint and Node 24 actions        | PASS   | `actionlint` passes with zero warnings; `actions/checkout` (`v7.0.1`) and `actions/setup-node` (`v7.1.0`) use pinned `node24` commit SHAs, and `.env.example` / CI `NUXT_DATABASE_URL` bind IPv4 `127.0.0.1`.                                                                                                                                                |
| Translation coalescing jitter hardening  | PASS   | Raised `COALESCE_MS` from 40 ms to 80 ms (four audio frames) and replaced frame-pacing call-count assumptions in `subtitle-stream.test.mjs` and `provider-sample-smoke.mjs` with pre-commit vs post-commit equality assertions so CPU contention on `ser7-homelab` cannot cause false-negative failures while still proving zero duplicate final HTTP calls. |
| Local CI and recovery smoke              | PASS   | Node 24.22.1 `npm run ci:local` (57 unit tests, line limits, formatting, strict types, builds and HTTP smoke) and `npm run test:recovery:db` pass cleanly.                                                                                                                                                                                                   |

## VAD silence gating and streaming text translation · 2026-11-22

| Check                                 | Status  | Evidence                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VAD silence gating and idle release   | PASS    | Loopback WebSocket and worker timer suites verify 160 ms (eight-frame) pre-roll retention, zero network frames during prolonged silence, 120 ms trailing hangover commits, silent unmuted mic suppression in `RoomSubtitles`, and clean 90 s idle speaker session release (`reason: 'idle'`).                                                                   |
| Shared recognition + text translation | PASS    | One `gpt-live-transcribe` session per active speaker drives `gpt-4.1-nano` streaming SSE `/v1/chat/completions` per subscribed target language (`sourceAlignment: 'aligned'`). Identical finalized transcripts reuse the streamed translation without a second HTTP request; matching source and output language families spend zero translation requests.      |
| Terminology glossary enforcement      | PASS    | Sample and stream suites verify target-language expressions are injected into the `gpt-4.1-nano` system prompt (`translationTermCount`), opt-out omits both hints and glossaries, and >6,000-byte contexts reject with `CONTEXT_TOO_LARGE` before network work.                                                                                                 |
| Local CI and PostgreSQL suites        | PASS    | Node 24.22.1 `npm run ci:local` (56 unit tests, line limits, formatting, strict workspace types, all builds and built HTTP smoke), `test:db` (20 tests), `test:management:db`, `test:providers:db`, `test:samples:db`, `test:languages:db`, `test:subtitles:db`, `test:terms:db`, `test:recovery:db` and `test:community:db` all pass on disposable PostgreSQL. |
| Live battle speech and cost telemetry | NOT RUN | Automated checks use synthetic loopback responses; live raid command accuracy, latency percentiles and actual post-deploy OpenAI billing reduction require live voice observation.                                                                                                                                                                              |

## Matching source and subtitle languages · 2026-10-26

| Check                                  | Status  | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Regression discriminator               | PASS    | All 13 newly added non-English cases failed on the English-only implementation because matching source transcription was not used. After repair, the cases cover the remaining 12 translation-language families plus both Chinese scripts, regional language codes, switching away from and back to matching speech, and target failure. Existing English revision, retraction and late-subscription cases remain covered.                |
| Local source and built runtime         | PASS    | Node 24.22.1 `npm run ci:local`: 55 tests, source limits, formatting, strict workspace types, all builds and built HTTP smoke.                                                                                                                                                                                                                                                                                                            |
| Saved-key matching-language probes     | PASS    | Isolated pipelines inside the production worker used the saved encrypted key, current terminology and authorized synthetic clips. Direct aligned output completed for English (3,684 ms audio / 10,588 ms elapsed), Chinese (3,936 / 9,816), Japanese (5,289 / 10,200) and Korean (4,141 / 10,931). Provider test leases and metadata-only audit records used the existing services. No room, listener or language configuration changed. |
| Source identification                  | PASS    | The larger ELD model identifies the Russian regression phrase. A local Franc check recognizes Indonesian where ELD has only a Malay model; a separate Malay negative control retains translation instead of incorrectly copying text as Indonesian.                                                                                                                                                                                       |
| Human accuracy and latency percentiles | NOT RUN | Synthetic samples prove implemented paths, not human/game acceptance or percentile performance. Text-language estimates can remain uncertain on short or mixed phrases. Background translation remains parallel for source-language changes.                                                                                                                                                                                              |

## English subtitle output · 2026-10-26

| Check                                                         | Status  | Evidence                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Regression discriminator                                      | PASS    | Before repair, English output remained empty despite a nonempty English transcript; the direct-caption and target-failure regressions failed. After repair, loopback WebSocket tests cover regional English, revisions, corrections, finality, retractions, late subscriptions, non-English/uncertain text, language switches and isolated target failure. |
| Local source and built runtime                                | PASS    | Node 24.22.1 `npm run ci:local`: 41 tests, formatting, source limits, strict workspace types, all builds and built HTTP smoke.                                                                                                                                                                                                                             |
| Saved-key English source                                      | PASS    | An isolated pipeline inside the production worker used the saved encrypted key and current terminology. A 3,684 ms synthetic English clip completed in 8,901 ms and produced three stable windows with identical original/output text, locally identified English and aligned text. No room or listener was created.                                       |
| Saved-key Chinese to English                                  | PASS    | A 3,936 ms synthetic Chinese clip completed in 10,794 ms and produced a nonempty stable independent English translation. The normal provider lease and language-validation services persisted a CURRENT proof for `en`; activation follows the new worker rollout.                                                                                         |
| Human speech, mixed-language accuracy and latency percentiles | NOT RUN | Synthetic speech establishes implemented provider paths, not human acceptance or a quality/latency benchmark. Local language identification can leave short or ambiguous commands uncertain. English translation remains parallel to preserve mixed-language audio; no provider-cost reduction is claimed.                                                 |

## Recognition terminology prompt limit · 2026-10-23

Room `/rooms/6` kept receiving host-browser audio, but its recognition setup
rejected the saved terminology's 1,380-character prompt with
`string_above_max_length` (maximum 1,024). That failure closed the shared speaker
stream and its translation. Descriptive prose now fits the provider limit,
preserving all literal keywords, alternatives and language hints separately.

| Check                                      | Status  | Evidence                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------ | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Regression discriminator                   | PASS    | The sample-streaming fixture now rejects recognition prompts over 1,024 characters. The short-context control passed before repair; the long Unicode context returned INVALID_CONFIGURATION. Both pass after repair, retaining every keyword and well-formed Unicode.                                                                                                      |
| Source and built runtime                   | PASS    | Node 24.22.1 `npm run ci:local`: 38 tests, formatting, source limits, strict types, all builds and built HTTP smoke.                                                                                                                                                                                                                                                       |
| Saved production terminology and providers | PASS    | An isolated patched speaker pipeline ran inside the production worker using the saved key and all 16 enabled terms (22 keywords). Its prompt was 1,024 characters. Synthetic English speech produced original text and incremental Chinese, Japanese and Korean translations, with zero stream failures over 10 seconds. No production room, listener or settings changed. |
| Deployment and human Discord-tab captions  | NOT RUN | Normal main release pending; no human audio was recorded.                                                                                                                                                                                                                                                                                                                  |

## Creator enters the room directly · 2026-10-22

| Check                                        | Status  | Evidence                                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Host-capture creation and refresh            | PASS    | Chrome submitted the supplied host character once against the built app and a freshly migrated disposable PostgreSQL database. The room showed the host, one member and the tactical map without verification; refresh restored the same room. Character-index responses were local fixtures; no production room or player was created. |
| Discord installation host handoff regression | PASS    | The real HTTP/PostgreSQL integration assertion fails against the previous installation response because `hostId` is absent. The repaired response retains the installation's host ID behind the existing browser binding.                                                                                                               |
| Local source and runtime checks              | PASS    | Node 24.22.1 `npm run ci:local`: strict workspace types, formatting, source limits, 37 tests, all builds and built HTTP smoke. The repaired real HTTP/PostgreSQL community integration also passes.                                                                                                                                     |
| Temporary admission failure and retry        | PASS    | In Chrome, an upstream fixture returns 503 on the second character lookup after creation. A second click enters the original room without retyping; the real disposable database contains exactly one room and one listener session after three lookups.                                                                                |
| Actual Discord installation                  | NOT RUN | No real guild was reinstalled for this change. Existing installation permission checks remain exercised by the integration fixture.                                                                                                                                                                                                     |

## Browser media gathering timeout · 2026-10-22

After the subtitle-clock repair, room `/rooms/5` still received zero host PCM
frames. The room uses PLAYER capture; the host authorized sharing the existing
Discord tab. Selecting that tab with audio sharing enabled still produced no
frames. Stored media receipts and edge HTTP timings showed repeated attempts,
while the page incorrectly reported broadcasting. The actual browser exception
was `Media gathering timeout`, before the SDP answer was submitted.

Browser negotiation now uses already collected candidates when the ten-second
deadline expires, preserving the configured ICE policy. Empty discovery and
cancellation still fail. The host status waits for an actual media connection,
and controlled fault logs identify only the negotiation stage and HTTP status.

| Check                                | Status  | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------ | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Regression discriminator             | PASS    | The extracted original gather behavior passes complete discovery and cancellation/empty controls, but rejects the partial-candidate deadline case. After repair, all three tests pass.                                                                                                                                                                                                                                                                                                                                                                                       |
| Source and built HTTP runtime        | PASS    | Node 24.22.1 `npm run ci:local`: 37 tests, formatting, source limits, strict workspace types, all builds and built HTTP smoke.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Real browser and production relay    | PASS    | An isolated Chrome page uses synthetic oscillator audio and the real host-capture composable. Two local worker threads received and decoded its audio. A separate ephemeral probe inside the production voice Pod used the existing relay configuration and also received and decoded the generated audio. With an additional unresponsive TURN fixture, the repaired browser submitted after 10,006 ms while gathering was still pending and delivered 34/34 voiced packets without decode errors. No real audio was recorded and no production player or room was created. |
| Human Discord subtitles after repair | NOT RUN | At source validation time, the corrected browser bundle was not yet deployed. The earlier server-clock release did not establish browser upload or human Discord delivery.                                                                                                                                                                                                                                                                                                                                                                                                   |

## Subtitle audio timer drift · 2026-10-22

Room `/rooms/5` was a running PLAYER-source room; its browser reported unavailable
subtitles. The worker forwarded only one 20 ms frame per interval callback.
Ordinary timer delay therefore accumulated audio until the bounded queue retired
the speaker's recognition and translation sessions. The playback branch already
compensated for this drift. Subtitle forwarding now also drains every due frame
against the monotonic clock, retaining its existing backlog and stall protection.

| Check                                   | Status  | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reproduction and repair                 | PASS    | Real loopback provider sockets receive 3 seconds of continuous PCM and a pause while callbacks run at 20 or 21 ms. Before repair, the 21 ms case fails because the speaker ends with UNAVAILABLE; after repair, both cases keep the same connections, deliver at least 149 voiced frames to recognition and translation, preserve silence, and reject a subsequent 200 ms stall.                                                                     |
| Source and built HTTP runtime           | PASS    | Node 24.22.1 `npm run ci:local`: runtime check, formatting, source limits, strict workspace types, 34 tests, all builds and HTTP smoke.                                                                                                                                                                                                                                                                                                              |
| Subtitle delivery integration           | PASS    | `npm run test:subtitles:db` passes the real private HTTP/player WebSocket/WebRTC scenario, including independent language faults and revocation.                                                                                                                                                                                                                                                                                                     |
| Host audio uplink                       | PASS    | The host-only WebRTC publication/guest playback test passes against a newly migrated disposable PostgreSQL database. An initial attempt against the older shared local database failed on its missing schema column; that database was left unchanged.                                                                                                                                                                                               |
| Live provider transport                 | PASS    | The patched speaker pipeline ran inside the existing production worker using its saved encrypted key. Authored synthetic English (5,755 ms) and Chinese (7,131 ms) speech completed without stream failures. English produced Chinese/Japanese/Korean text; Chinese produced original text and Japanese/Korean translation. All three enabled paths remain validated. No room, settings or credentials were changed and no human audio was recorded. |
| Speech and translation accuracy         | FAIL    | These two synthetic clips are not battle-quality acceptance. Source recognition rendered English “Retreat” as “Retrieve” and Chinese “向” as “象”; Chinese-to-Japanese translation rendered a three-second countdown as one second. Already-Chinese speech produced no Chinese translation, as documented; its original captions remain available.                                                                                                   |
| Human microphone and production rollout | NOT RUN | At source-validation time, the user's physical microphone was not recorded and the normal main release had not yet run. Synthetic provider output does not prove this browser's microphone quality or end-to-end recovery.                                                                                                                                                                                                                           |

## CVE-2026-111497 runtime remediation · 2026-10-22

The upstream Node.js security release fixes a Brotli decoder out-of-bounds write.
The production web and voice binaries reported Node 24.18.0 before remediation.
Build, web, voice, migration, recovery and media-validation pins now require
Node 24.22.1; both official container bases are pinned by digest. Historical
24.18.0 results below describe the runtime used for those earlier checks.

| Check                                    | Status  | Evidence                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upstream regression discriminator        | PASS    | In a network-disabled, read-only, resource-limited container, Node 24.18.0 fails the upstream invalid-block-switch assertion with `ERR__ERROR_FORMAT_BLOCK_LENGTH_1` / -9. Node 24.22.1 rejects the same fixture with `ERR__ERROR_FORMAT_BLOCK_SWITCH` / -17, including byte-at-a-time streaming. No malformed input was sent to production. |
| Official fixed container bases           | PASS    | The digest-pinned 24.22.1 Alpine and Debian slim images pass `scripts/check-node-runtime.mjs`; local macOS arm64 passes too.                                                                                                                                                                                                                 |
| Source and built HTTP runtime            | PASS    | `npm run ci:local` on Node 24.22.1: runtime regression, formatting, source limits, strict workspace types, 32 unit tests, all builds and built HTTP smoke. Workflow validation also passes `actionlint`.                                                                                                                                     |
| PostgreSQL contracts                     | PASS    | `npm run test:db`: all 20 tests pass against a task-owned disposable PostgreSQL 16 container.                                                                                                                                                                                                                                                |
| HTTP and process integration             | PASS    | `test:management:db`, `test:providers:db`, `test:samples:db`, `test:languages:db`, `test:subtitles:db`, `test:recovery:db` and `test:community:db` pass on the fixed runtime. Provider replies are local fixtures.                                                                                                                           |
| Native media and admission               | PASS    | `npm run test:media:db`: both native Opus/WebRTC source tests and the full media-admission smoke pass. Live Discord reception was not exercised.                                                                                                                                                                                             |
| Production image publication and rollout | NOT RUN | At source validation time, the automatic main release remains pending. It must run the regression inside both completed production images before publishing, then reconcile all workloads through the existing GitOps path.                                                                                                                  |

References: [Node.js advisory](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases),
[fixed LTS release](https://nodejs.org/en/blog/release/v24.22.1/), and
[upstream regression fixture](https://github.com/nodejs/node/commit/b5f41529df).

## GitHub repository link · 2026-10-21

| Check                                 | Status  | Evidence                                                                                                                                                                         |
| ------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source and built runtime              | PASS    | `npm run ci:local`: formatting, source limits, strict workspace types, 32 unit tests, all builds and built HTTP smoke.                                                           |
| Header link and keyboard access       | PASS    | In-app browser preview: official GitHub asset loads, target measures 44 × 44 px, Tab shows a focus outline, and Enter navigates to `https://github.com/portwatcher/babel-aion2`. |
| Localized accessible name             | PASS    | Switching the header selector through English, Simplified Chinese, Japanese and Korean updates the link's accessible name.                                                       |
| Authenticated administrator rendering | NOT RUN | The shared header keeps the link and hides the language selector in administrator mode; no authenticated administrator browser session was used.                                 |

## Visible original subtitles · 2026-10-21

Scope: show the existing original transcript beneath the translated subtitle in
both the listener panel and its shared compact Picture-in-Picture presentation.

| Check                             | Status  | Evidence                                                                                                                                                                                                                                                |
| --------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bilingual layout and reflow       | PASS    | Chrome/macOS local component preview with explicitly synthetic captions: 320, 375, 768 and 1280 px widths; standard, large and extra-large sizes; long and unbroken text. Source stays below translation, with no horizontal overflow or line clamping. |
| Source and status states          | PASS    | The same preview covers source-before-translation, translation-before-source, whitespace-only source, waiting, reconnecting, language change and quota failure. Empty source rows are omitted and existing unavailable states remain visible.           |
| Localization and contrast         | PASS    | Original/live labels render from all four existing catalogs; English, Japanese and Korean source text retain their own language metadata. Existing muted text measures 10.29:1 on the main subtitle surface and 9.95:1 on the compact base background.  |
| Source and built runtime          | PASS    | `npm run ci:local`: formatting, source limits, strict workspace types, 32 unit tests, all builds and built HTTP smoke.                                                                                                                                  |
| Native PiP, live speech and delay | NOT RUN | Compact component rendering was checked; native window chrome, game display modes and live provider/audio latency were not exercised. The change adds no provider or transport work.                                                                    |

## Player capture input selection · 2026-10-19

Scope: the player-source option is named player capture; the host chooses and
switches the broadcast input (computer audio or any audio input) inside the room.

| Check                    | Status  | Evidence                                                                                                                                                                                                                                                                                                                          |
| ------------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source and built runtime | PASS    | `npm run ci:local`.                                                                                                                                                                                                                                                                                                               |
| Input switching logic    | PASS    | Local dev server, in-app browser, with the input switcher mounted on a temporary page and synthetic oscillator tracks: device → computer audio replaced the sender track without renegotiation and stopped the old one; mute disabled the track; a share without audio reported no audio; ending the share returned to selection. |
| Layout                   | PASS    | Switcher at 375 px has no horizontal scroll.                                                                                                                                                                                                                                                                                      |
| Real capture             | NOT RUN | The browser pane blocks devices; no real microphone, screen-share audio, permission prompt or production room was exercised.                                                                                                                                                                                                      |

## Player audio source · 2026-10-19

Scope: room creation chooses a host-microphone or Discord source; a host-microphone
room publishes the host character's browser microphone without Discord.

| Check                             | Status  | Evidence                                                                                                                                                                                                                                                   |
| --------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source and built runtime          | PASS    | `npm run ci:local`: line limits, formatting, strict types, unit tests, all builds and the built HTTP smoke.                                                                                                                                                |
| Player-room storage and ownership | PASS    | `npm run test:db` (17 tests, disposable PostgreSQL 16) including `player-rooms.test.ts`: no Discord fields, per-room source groups and concurrent ownership, host exposed only while running, restart without a credential.                                |
| Host uplink over real WebRTC      | PASS    | `apps/voice-worker/test/player-uplink.test.mjs`: Werift browser peers and real Opus. Only the host is offered an uplink; its tone is decoded, mixed and heard by a guest; the host receives nothing back; detach, peer close and room stop end publishing. |
| Existing media and subtitle paths | PASS    | `media-publication.test.mjs`, `subtitle-delivery.test.mjs`, `scripts/media-smoke.mjs` and `npm run test:community:db` against the same migrated database.                                                                                                  |
| Creation page and endpoint        | PASS    | Local in-app browser on the built server: source selector, host field and Discord-unavailable state render; an unknown host ID returns AION2 Index 404 through `POST /api/player/rooms/hosted`.                                                            |
| Real browser microphone and TURN  | NOT RUN | No Chrome `getUserMedia` capture, permission prompt or production relay was exercised; no real AION2 character was used to create a room.                                                                                                                  |

## Speech-to-subtitle latency tracing · 2026-10-19

| Check                         | Status                    | Evidence                                                                                                                                                                       |
| ----------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Source and built runtime      | PASS                      | `npm run ci:local` passes, including new speech-turn, probe, relay and telemetry tests.                                                                                        |
| Trace chain                   | PASS                      | In-memory exporters show turn → translation spans in the worker and relay → transit/render spans continuing the same trace ID from a worker `traceparent`.                     |
| Browser privacy boundary      | PASS                      | A loopback worker stream with trace context reaches the relay; the browser-bound event contains no `traceparent` or speech timestamp, only the server keeps it.                |
| Built worker startup          | PASS                      | The first CI run caught the ESM worker bundle failing on OpenTelemetry's CommonJS `require`; with a `createRequire` banner it reports ready, with or without an OTLP endpoint. |
| Unreachable collector         | PASS                      | A collector that accepts and never answers does not hold `stopTelemetry` beyond its 300 ms bound.                                                                              |
| Production traces and metrics | WAITING FOR CONFIGURATION | Requires the infra OTLP environment and collector egress rollout; then real Discord speech in Grafana.                                                                         |

## Interface copy and responsive layout cleanup · 2026-10-19

Scope: every player page (room list, room entry, joined room, map, room
creation, error page) and the administration copy, reviewed against the
`better-*` interface skills. Removed restated eyebrows, taglines, footer and
per-field caveats; merged the joined-room status lines and the duplicate
channel-status block into one status line; moved subtitles above settings.

| Check                               | Status  | Evidence                                                                                                                                                       |
| ----------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source and built runtime            | PASS    | `npm run ci:local` and `npm run test:community:db` pass with updated SSR heading and label assertions in all four interface locales.                           |
| Reflow at 320, 375, 768 and desktop | PASS    | Local in-app browser: room list, entry and creation pages, and the joined-room components rendered with fixture props, show no horizontal scroll at any width. |
| Joined room with a live session     | NOT RUN | The joined view was checked with fixture props on a temporary local page; no live Discord audio or subtitle stream was connected.                              |

## Website administration scope and requested languages — 2026-10-19

| Check                                | Result  | Evidence                                                                                                                                                                                                                   |
| ------------------------------------ | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source and runtime gate              | PASS    | `npm run ci:local`: 19 tests, strict types, formatting, all runtime builds and built HTTP smoke                                                                                                                            |
| Website-wide administration          | PASS    | `npm run test:community:db`: authenticated status succeeds without rooms even with an obsolete room ID; reads create no room. The same regression returned 404 before the repair                                           |
| Existing room workflows              | PASS    | Community HTTP/PostgreSQL checks preserve installation, admission, room isolation, map synchronization, nickname revocation and automatic empty-room disbanding                                                            |
| Requested production languages       | PASS    | The saved key configured both actual OpenAI models. A clearly synthetic 4.507-second English command passed real path validation for `zh-Hans`, `ja` and `ko`; all three were enabled through the existing domain services |
| Credential preservation              | PASS    | The operator checked the encrypted key envelope before and after language setup; it was unchanged and plaintext stayed inside the production pod                                                                           |
| Battle quality and game display mode | NOT RUN | Functional sample validation does not establish real PVP accuracy, mixed-language command quality or AION2/PiP acceptance                                                                                                  |

Administration contains only the website OpenAI API Key and game terms. The room
selector, Discord fields, members, language editor, audio sample UI, service
dashboard and room start/stop controls were removed. No rename feature was added.
Production output languages are actual configured paths; no players, subtitles
or validation results were fabricated.

## Numbered room links · 2026-10-19

| Check                             | Status  | Evidence                                                                                                                                                                                                                                                                                                          |
| --------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public address regression         | PASS    | The extended HTTP/PostgreSQL suite fails against the preceding runtime because creation returns no public numbers instead of 1, 2 and 3.                                                                                                                                                                          |
| Populated database upgrade        | PASS    | `npm run test:db`: 16 tests pass. Reverse insertion order is upgraded to chronological numbers 1 and 2; concurrent writers receive 3 and 4; deletion and repeated migration preserve existing numbers and advance to 5.                                                                                           |
| Source and built runtime          | PASS    | `npm run ci:local`: strict types, 19 tests, all builds and built HTTP checks. Schema generation reports no drift.                                                                                                                                                                                                 |
| Numbered entry and room isolation | PASS    | `test:community:db` verifies directory links, creation/resume/retry numbers, invalid parameters, character admission and cross-replica map authorization. Local browser verification returns to `/rooms/1`; refresh and verification-page revisit retain one generation-1 session. Old UUID room URLs return 404. |
| Production release                | NOT RUN | Pending source validation and integration.                                                                                                                                                                                                                                                                        |

## Empty-room automatic disbanding — 2026-10-19

The public room lifecycle uses a fixed five-minute empty window, with a 30-second
web reconciliation interval. New entry prevents expiry, confirmed final transport
shutdown starts a fresh window, and unpublished legacy rooms remain excluded.
Migration 0016 preserves room history and gives existing community rooms an initial
five-minute grace window. Newly published legacy rooms also start a full window.

| Check                            | Result  | Evidence                                                                                                                                                                                                                                                               |
| -------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Original regression              | PASS    | The new PostgreSQL lifecycle test failed on the original implementation because an unused room stayed running after its deadline.                                                                                                                                      |
| PostgreSQL lifecycle             | PASS    | Normal listener service entry, leave and reconciliation verify pre-deadline retention, never-joined expiry, ACTIVE/JOINING retention, recent final leave, unconfirmed media closure, two replicas, racing entry, no re-entry/restart and an occupied guild sibling.    |
| Full source validation           | PASS    | `npm run ci:local`: formatting, source limits, strict workspace types, 19 unit tests, all builds and built HTTP smoke. `npm run test:db`: 15 tests pass on a freshly migrated disposable local database.                                                               |
| Built HTTP timer and access      | PASS    | `npm run test:community:db` triggers the built web timer and verifies directory removal and 404 responses for configuration, players, entry and administrator settings across two replicas. `npm run test:management:db` also passes after repairing H3 error mapping. |
| Live five-minute waiting / audio | NOT RUN | Local time-boundary fixtures backdate persisted timestamps; they do not establish human playback or a five-minute production wall-clock observation.                                                                                                                   |

## Host room closing · 2026-10-19

| Check                      | Result  | Evidence                                                                                                                                                                                                                                                  |
| -------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL close semantics | PASS    | `room-close.test.ts` on a freshly migrated database: member 403, wrong credential 401, replaced host 410, host close tombstones the room, ends both sessions with `ROOM_CLOSED`, revokes delivery, keeps sibling rooms. `npm run test:db`: 18 tests pass. |
| HTTP across replicas       | PASS    | `npm run test:community:db`: host ID exposed in config, member and cross-origin close rejected, host close returns `ROOM_CLOSED`, guest snapshot on the other replica reports it, directory/config drop the room on both.                                 |
| Browser flow               | PASS    | Local built server with fixture character index: a guest is returned to the room list with "The host closed the room." when the host closes; the host sees Close room, confirms, and returns with "Room closed."                                          |
| Full source validation     | PASS    | `npm run ci:local`: formatting, line limits, strict types, unit tests, builds and built HTTP smoke.                                                                                                                                                       |
| Production / live audio    | NOT RUN | Not observed against a live Discord or player-audio broadcast.                                                                                                                                                                                            |

## Direct room links and character verification · 2026-10-19

| Check                                                    | Status  | Evidence                                                                                                                                                                                                                            |
| -------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dedicated verification route and server rendering        | PASS    | The extended `test:community:db` check fails with 404 on the preceding runtime and passes on `/rooms/:roomId/verify`. Japanese SSR includes the verification form; neither verification nor un-restored room HTML includes the map. |
| Missing session and rejected character                   | PASS    | Local in-app browser opens a direct room URL and reaches `/verify`; a disallowed fixture character stays there with an admission error.                                                                                             |
| Successful entry, refresh and verification bypass        | PASS    | The same browser verifies an allowed fixture character, returns to its original room, refreshes and visits `/verify` again. PostgreSQL still contains one generation-1 session throughout those actions.                            |
| Temporary restoration failure                            | PASS    | An exclusive lock on the isolated fixture's listener table causes recovery to time out. The URL stays on the room and offers Retry; releasing the lock restores the existing session without a new generation.                      |
| Leave and ended-session handling                         | PASS    | Explicit leave returns to verification. A second explicit fixture entry later receives a persisted terminal state and returns with its removal notice, without automatic re-entry.                                                  |
| Source checks and built runtime                          | PASS    | `npm run ci:local` and `npm run test:community:db` pass.                                                                                                                                                                            |
| Live character data and live audio in this browser check | NOT RUN | Browser acceptance uses the existing local AION2 Index response fixture, PostgreSQL and the actual built web runtime. It starts no production listener, provider or Discord connection.                                             |

## Subscriber-driven provider lifetime — 2026-10-19

| Check                          | Result  | Evidence                                                                                                                                                                                                            |
| ------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full source and runtime checks | PASS    | `npm run ci:local`: source limits, formatting, strict types, 19 tests, all builds and built HTTP smoke after reconciling the independent-room changes                                                               |
| Shared target lifetime         | PASS    | Real loopback WebSockets retain a target for its remaining listener, close on the last unsubscribe, discard held-handshake audio, and reopen a fresh target while another language continues                        |
| Listener transport lifetime    | PASS    | `npm run test:subtitles:db`: closing all actual player sockets closes recognition and translation while languages remain enabled; a returning listener opens only its requested target and receives fresh fragments |
| Database regression suite      | PASS    | `npm run test:db`: all 14 tests on an isolated local database                                                                                                                                                       |
| Regression controls            | PASS    | The target-lifetime case failed before removing the release grace. The real-player case failed with the old room owner restored, then passed after subscriber-driven cleanup                                        |
| Production rollout             | NOT RUN | Source and local runtime validation only; merging `main` triggers the existing automatic deployment                                                                                                                 |

The provider regression owns the connection and pending-audio lifecycle contract;
the existing player integration owns cross-transport release and recovery. Both
exercise actual sockets without adding production-only test hooks. Loopback
evidence does not measure real-provider latency, quality or billing.

## Multiple rooms sharing a Discord source · 2026-10-19

Scope: creation and audio fan-out for multiple independent rooms on one Discord
guild. Discord installation supplies server identity; no read seeds a default
room and no administrator setup is required. Migration 0015 removes the guild's
community-room uniqueness constraint without deleting existing rooms or sessions.

| Check                                        | Status  | Evidence                                                                                                                                                                                                  |
| -------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Default-room regression                      | PASS    | The added HTTP/PostgreSQL check failed against the preceding runtime because public/admin reads inserted one room; the repaired runtime leaves the room table empty until explicit creation.              |
| Source checks, native audio and builds       | PASS    | `npm run ci:local`: 18 tests, including actual Opus decoding in two destinations and continued delivery after stopping one; built HTTP/Access smoke passes.                                               |
| Durable source grouping and ownership        | PASS    | `npm run test:db`: 14 tests, including one receiver group for two same-guild rooms and source eligibility while the canonical room is stopped and its sibling runs.                                       |
| Repeated bot installation and room isolation | PASS    | `npm run test:community:db`: separate OAuth installations for the same guild produce distinct rooms, same-install retries preserve the room, and nickname/admission/map checks remain scoped to the room. |
| Management and runtime recovery              | PASS    | `npm run test:management:db` and `npm run test:recovery:db`: installed bindings reject reassignment; existing credential/state boundaries and killed web/voice runtime recovery pass.                     |
| Live multi-room Discord playback             | NOT RUN | The shared receiver/encoder and authorization boundaries are tested locally. Simultaneous human playback in multiple production rooms has not been verified.                                              |

The worker receives Discord audio once per guild and encodes original audio once.
Room subtitle consumers retain their own authorization and provider processing;
this is not evidence of cross-room sharing of recognition/translation sessions.
The first configured source channel is shared by additional rooms; creation
cannot silently switch that receiver to another channel.

## Interface localization — 2026-10-19

Scope: local source and built-server checks for player interface localization and
English-only administration. Before merging, the change was reconciled with the
new community-room and tactical-map implementation on `origin/main`. The first
local browser evidence below describes the earlier listening-room screen.

| Check                                          | Result  | Evidence                                                                                                                                                                                                                                        |
| ---------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local validation                               | PASS    | `npm run ci:local`: strict workspace types, formatting, source limits, 18 unit tests, all builds and HTTP smoke pass                                                                                                                            |
| SSR detection and fallback                     | PASS    | Concurrent built-server requests render English, Simplified Chinese, Japanese and Korean lobby and room-creation forms; weighted preferences, q=0 exclusions, invalid/missing preferences and unsupported-language English fallback pass        |
| Saved SSR choice                               | PASS    | Cookie preference overrides browser headers; cn/jp/kr aliases normalize and invalid values fall back to detection                                                                                                                               |
| Administrator and error boundaries             | PASS    | Korean 404 content is translated; protected /admin, nested and encoded administrator paths retain 401 and render English despite a Japanese cookie and Chinese browser preference                                                               |
| Browser selection and persistence              | PASS    | Codex in-app browser selects all four locales, updates headings/metadata/accessibility text, preserves typed nickname across selection, retains Japanese after reload and restores it after returning from the English administrator error page |
| Hydration and narrow layout                    | PASS    | Fresh public-page load has no browser warnings/errors; Korean view at 320px has a 320px document width with no horizontal overflow                                                                                                              |
| Authenticated administrator forms              | NOT RUN | All administrator copy and feedback were translated and type-checked; this local browser check does not establish an authenticated Access session                                                                                               |
| LocalStorage-only and blocked-storage recovery | NOT RUN | The code guards unavailable storage and restores preferences after hydration; browser checks covered ordinary persistence, not storage removal or denial                                                                                        |
| Live listener and PiP locale changes           | NOT RUN | Translated reactive notices and PiP metadata compile; a live audio session was not exercised for this copy change                                                                                                                               |

Community-room reconciliation: **PASS**. `node scripts/community-smoke.mjs`
ran against a migrated, isolated local PostgreSQL database after the main merge.
It verifies Japanese room-entry and map SSR plus an authenticated administrator
response forced to English despite Japanese browser and Korean saved preferences.
Existing room isolation, admission, map persistence and revocation checks also pass.

The new HTTP regression initially exposed an administrator error-page locale
leak through Nuxt's internal error URL. Reading the original SSR context URL fixed
the owner boundary, and the same regression now passes. Interface catalogs do not
enable subtitle languages or validate provider translation quality.

## Automatic delivery pre-merge validation — 2026-10-19

These results describe validation before the first automatic main release.
The [CI and release runs](https://github.com/portwatcher/babel-aion2/actions/workflows/ci.yml)
record the tested source SHA, runtime image probes, publication and GitOps update.
ArgoCD health and workload readiness independently establish deployment success.

| Check                             | Result | Evidence                                                                                                                              |
| --------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Workflow syntax and shell checks  | PASS   | `actionlint .github/workflows/ci.yml`, including ser7 runner labels and expression validation                                         |
| Full local source gate            | PASS   | `npm run ci:local`: 267 source files, maximum 495 lines, formatting, strict types, 18 tests, all runtime builds and built HTTP smoke  |
| Database and room workflow parity | PASS   | The workflow sequence passed locally on a new disposable PostgreSQL database: migrations twice, 12 DB tests, management and room HTTP |
| Complete Git history scan         | PASS   | Gitleaks with redacted output: no findings in the implementation history                                                              |

The workflow performs publication only for a current `main` commit after these
checks and packaged image probes pass. Registry destinations and credentials are
configured through GitHub settings; production manifests and the image updater
remain in private infra. See [release setup](deployment.md#automatic-main-releases).

## Multi-room and map source validation — 2026-10-19

This feature is implemented on top of `d6b66f3` and has not been deployed. The
production evidence below still describes the earlier release. Configuration and
limits are documented in [multi-room setup](multi-room-and-map.md).

| Check                                             | Result                    | Evidence                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full local gate                                   | PASS                      | `npm run ci:local`: source limits, formatting, strict type checks, 18 tests, complete web/worker/recovery build and built HTTP smoke                                                                                                                                                           |
| Existing database contracts                       | PASS                      | `npm run test:db`: 12 tests on the disposable task-local PostgreSQL database                                                                                                                                                                                                                   |
| Multi-room HTTP and storage                       | PASS                      | `npm run test:community:db`: two real built web replicas and an isolated migrated database; required server, optional IDs, exact region/server/case admission, upstream outage/schema rejection, independent sessions, idempotency, selected-room administration and existing-room publication |
| Installation guards                               | PASS                      | The same HTTP suite verifies browser/state binding, replay denial, skipped-install denial, bot application identity, effective channel-overwrite permissions, wrong-channel rejection and one room per guild                                                                                   |
| Collaborative map                                 | PASS                      | The same suite verifies authenticated author metadata, room isolation, bounds, retry deduplication, own-only erasure, cross-replica reads/deletes, old-generation denial and restart persistence                                                                                               |
| Real Index API                                    | PASS                      | The production adapter returned an exact indexed Asia/Siel character from the public live API; no mocked response was used for this probe                                                                                                                                                      |
| Desktop browser                                   | PASS                      | Local in-app browser: join, freehand stroke, visible ID signature, aligned zoom, original JPEG tiles through native level 7, map eraser and refresh restoration                                                                                                                                |
| Narrow layout                                     | PASS                      | 390 × 844 viewport: controls wrap, map remains usable, ID list follows the map, and the same stroke stays aligned after resize                                                                                                                                                                 |
| Live Discord installation and multi-guild receipt | WAITING FOR CONFIGURATION | OAuth application credentials/redirect and a real authorized installation are needed. HTTP fixture evidence does not establish live Discord authorization or simultaneous DAVE receipt                                                                                                         |
| Physical touch gesture and deployment capacity    | NOT RUN                   | Leaflet pinch support is enabled; a real touch device and production concurrency measurements were not part of this run                                                                                                                                                                        |

The initial cross-origin tile load failed in the browser. The implemented fixed
site resource endpoint fetches and caches original public JPEG tiles; the final
browser run loaded those resources and retained the source watermark/attribution.

## Current acceptance status — 2026-10-19

The complete `design.md` delivery is unfinished. Production runs web, voice and
the private recovery controller from source
`e5a7499ed7558e5d8ed34590053c0806b2480ccd`. The latest rollout preserves the
configured room and existing listener while adding confirmed Pod retirement.
The dated reports below retain the conditions of each run. A local or isolated
PASS applies only to that named check, not automatically to production.

| Acceptance area                              | Result                    | Evidence and remaining dependency                                                                                                                                                                                               |
| -------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web release and access boundaries            | PASS                      | Two production web replicas and 13 migrations are ready; public browser/assets and direct-origin rejection checks passed in the earlier release and protected management remains accessible after the latest rollout            |
| Local listener, media and subtitle contracts | PASS                      | Built application suites cover nickname replacement, actual peer closure, per-member PCM, shared subtitle transport and child-process recovery; live provider responses are not part of these proofs                            |
| Production voice infrastructure              | PASS                      | One ready worker, authenticated private control, configured pool budgets, actual pod/public TURN forwarding and normal Chrome media connection/exit passed; see the current deployment report                                   |
| Production Discord configuration             | PASS                      | Human Access login, normal encrypted-credential save and separate start succeeded. ALL_CHANNEL reports LISTENING with no failure reason; a real browser listener connected while the source was live                            |
| Production single-member receipt             | PASS                      | After the human joined the configured voice channel, the actual worker reported the correct member identity and 282 decoded frames at 02:03 UTC, generation 9, with no failure reason                                           |
| Production session and PiP lifecycle         | PASS                      | Real Chrome replacement, same-session refresh, playback action, administrator removal and PiP closure passed against deployed replicas; independent persisted transport receipts confirm closure                                |
| Graceful production worker replacement       | PASS                      | Settings and listener generation survived GitOps replacement. A cross-node TURN routing regression was reproduced and corrected; the browser reconnected and the new source decoded another 29 frames                           |
| Production snapshot restoration              | PASS                      | The current release restored all 20 application/migration tables, 13 migrations, Pod ownership, schema, sequences and one encrypted Discord credential into isolated local PostgreSQL; its published web image passed readiness |
| Isolated whole-container recovery            | PASS                      | Real Kubernetes SIGKILL closes scoped web/media records, unblocks nickname replacement and preserves a surviving web connection; synthetic unknown status stays blocked while another Pod can retire                            |
| Production recovery deployment               | PASS                      | Healthy private controller, scoped permissions, Pod-bound runtime owners and finalizers are deployed. Settings and listener generation survive; Discord reconnects automatically after about two minutes of retries             |
| Single-member audible playback               | PASS                      | After the relay correction and browser reconnection, the human confirmed hearing their own Discord voice through the production Babel webpage                                                                                   |
| Multiple-member behavior                     | NOT RUN                   | Simultaneous speakers, production source separation and production member leave/re-entry remain outstanding                                                                                                                     |
| Live subtitle quality                        | WAITING FOR CONFIGURATION | OpenAI streaming adapters are implemented; representative multilingual battle commands are needed to validate each chosen output language                                                                                       |
| Native window and game use                   | NOT RUN                   | Real Chrome subtitle-window opening and replacement-driven closure passed with subtitles disabled. Native desktop inspection failed; background audible playback and actual AION2 display mode remain unverified                |
| Deployed latency and capacity                | NOT RUN                   | Production transport now connects, but actual source/playback timing, load and player networks including mainland China remain unmeasured; connection success is not end-to-end latency evidence                                |
| Production disaster recovery                 | NOT RUN                   | Production-snapshot restoration and isolated published-image rollback passed. Durable backup retention, old-service fencing, production failover and live deployment rollback remain outstanding                                |

An empty production language list and disabled subtitle configuration are intentional and do not block
the web release or original-audio deployment. Optional character enrichment is
disabled under the source policy recorded below; nickname entry remains available.

Latest OpenAI source checks: `npm run ci:local` is PASS with first-party source
bounds (maximum 495 lines), formatting, strict types, 17 tests, builds and built
HTTP smoke. `test:db` passes 13 real PostgreSQL tests. Earlier child-process
recovery evidence is recorded separately. `design.md` and `GOAL.md` remain identical.

## OpenAI continuous subtitles — 2026-10-19

The current refactor replaces the retired provider adapters with
`gpt-live-transcribe` (`delay: minimal`) and `gpt-realtime-translate`. One encrypted
OpenAI API Key serves both purposes. Direct-audio translation runs concurrently
with recognition and publishes every transcript fragment immediately. Chinese
script formatting is local. Recognition hints are supported; custom translation
glossaries are not. Independent streams have no fabricated utterance alignment.

| Check                                     | Status  | Evidence                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local CI                                  | PASS    | `npm run ci:local`: source bounds, formatting, strict types, 17 tests, web/migration/worker/recovery builds and built HTTP smoke                                                                                                                                                                                                              |
| Database and retiring providers           | PASS    | `npm run test:db`: 13 tests on disposable PostgreSQL, including revoking retired paths/proofs, removing their encrypted history and preserving the OpenAI configuration                                                                                                                                                                       |
| Provider management                       | PASS    | Built HTTP + PostgreSQL: encryption, protected reads, replacement/restore preservation, cross-process leases, stale results and audit redaction                                                                                                                                                                                               |
| Sample and language administration        | PASS    | Built HTTP + PostgreSQL: upload bounds, real paced PCM, source hints only, one key referenced by both roles, independent windows, quota/silence, snapshot changes, proof persistence and fail-closed activation                                                                                                                               |
| Continuous transport                      | PASS    | Actual local provider WS → worker private HTTP → built player WS, with an actual WebRTC receiver: shared targets, incremental fragments, no replayed prefixes, source replacement, target faults, language changes and physical nickname revocation                                                                                           |
| Handshake and recovery isolation          | PASS    | Real loopback WS: a held target handshake does not stop another target or source frames; only 100 ms is retained; transient target reconnect preserves shared recognition; older source completion cannot overwrite newer text                                                                                                                |
| Real model access and incremental output  | PASS    | Server-side live API probe decrypted the authorized stored key in memory. A 5,644 ms synthetic English clip produced Japanese/Korean/Chinese before audio ended; all targets drained through `session.closed`                                                                                                                                 |
| Observed first text                       | PASS    | One live sample after prepared handshakes: original 772 ms; Japanese 1,092 ms; Korean 3,327 ms; Chinese 2,324 ms. Cold preparation 1,080 ms. This is not a latency percentile or a quality benchmark                                                                                                                                          |
| Packaged runtime startup and recovery     | PASS    | A direct compiled-worker start exposed incompatible bundled CommonJS `ws` imports before production switched. Keeping `ws` as an installed runtime dependency fixes startup; `npm run test:recovery:db` passes both actual worker/media and web/socket crash-recovery checks. CI now runs this packaged-runtime gate before image publication |
| Browser provider setup                    | PASS    | Actual built administrator page renders one blank saved-key replacement field, no model/endpoint/provider selectors, and explicit recognition-only terminology guidance; interface localization and English administration are preserved                                                                                                      |
| Representative multilingual battle speech | NOT RUN | No accuracy evaluation on authorized real commands, overlapping speakers or terminology; same-target-language omissions need explicit evaluation                                                                                                                                                                                              |
| Discord-to-screen latency and capacity    | NOT RUN | The live probe begins at paced PCM input, and the local integration ends at player WS reception; production capture, network and browser rendering are not measured together                                                                                                                                                                  |

The supplied key was saved encrypted in runtime database storage and read back
successfully without exposing it. No production output language was enabled.
The source implementation and migration are verified separately from deployment.
Earlier provider-specific results below are historical and do not validate this
refactor. See [streaming limits](streaming-subtitles.md) and
[provider configuration](providers-and-languages.md).

## Production recovery-controller rollout — 2026-10-19

The private self-hosted Linux AMD64 release of source `e5a7499` passed the same
18-test CI suite, 11 PostgreSQL tests, repeatable migrations and both packaged
runtime probes before publication. GitOps then applied migration 0012 and the
controller before rolling managed web and voice Pods. All four Pods were ready
with zero restarts; the running image digests matched publication and ArgoCD was
Synced / Healthy. See [current deployment](deployment.md#current-web-and-voice-verification--2026-10-19).

At 04:09 UTC, the database had 13 migrations and three active runtime owners,
each bound to its actual immutable Pod UID. Both web Pods and the voice Pod had
the required finalizer and no Kubernetes token; only the controller mounted its
scoped token. Controller liveness and readiness returned 200. Authorization
checks allowed namespace Pod list/delete and rejected Secret reads, cluster-wide
Pod listing and `patch pods --subresource=status`. Ten sampled database
connections were below the configured role limit; this is not a capacity test.

A digest covering stored room settings and the encrypted Discord credential was
unchanged. The same listener session and nickname generation remained ACTIVE,
with one player socket and one media connection. Chrome reconnected without a
manual refresh or new entry, and the authenticated management page displayed the
connected source. No provider or output language was enabled.

The source retried with the generic DISCORD reason during the rollout. The old
source closed at 04:02:13 UTC; the successful new source was claimed at 04:04:03
and observed LISTENING at 04:06 and 04:09, generation 22. No room settings,
permissions or network changes were needed. The underlying transient failure was
not diagnosed; the outage must not be described as uninterrupted audio. No new
speech was supplied during this rollout check. The earlier human-confirmed
audible playback remains a separate result. Production abrupt container loss
and independent fencing of an unknown host were not tested by this rollout.

## Kubernetes container-loss recovery — 2026-10-19

The pre-fix built application reproduced a real failure in isolated Kubernetes:
SIGKILL stopped the actual web socket (1006), and session identity survived, but
the old owner/transport remained unconfirmed. Unrelated admission was ACTIVE;
same-nickname replacement remained JOINING. The existing surviving-parent tests
could not exercise this whole-container failure.

The repair binds supervised runtimes to immutable Pod identity and supplies a
private controller with durable admission barriers and scoped, independently
verified kubelet termination receipts. See [Kubernetes recovery](kubernetes-recovery.md).

| Check                                           | Result  | Evidence                                                                                                                                                                                                                          |
| ----------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Controller unavailable                          | PASS    | After real container SIGKILL, a restarted supervisor starts no replacement child and commits retirement intent. Same-nickname entry waits; unrelated admission remains available                                                  |
| Web container recovery                          | PASS    | Restoring the controller persists actual terminal-container evidence, closes only that Pod's socket/owner, and makes replacement ACTIVE. A second replica's actual connection remains open                                        |
| Unknown state and independent progress          | PASS    | With the worker kubelet suspended, an explicitly simulated Failed/137/ContainerStatusUnknown status retains its real responding WebSocket and unknown owner. Another never-started Pod seals admission and releases its finalizer |
| Worker container recovery                       | PASS    | The normal media API allocates a real peer with ICE candidates. SIGKILL stops the worker container; verified Pod evidence closes its media/owner records, and the same session/generation obtains a fresh offer after replacement |
| Storage and earlier recovery                    | PASS    | Eleven PostgreSQL tests include Pod admission/idempotency/late reservation and unchanged owner-lock fencing. Both real child-process web and ICE/DTLS worker recovery suites pass                                                 |
| Isolation and cleanup                           | PASS    | Only labelled, generated-data fixtures are affected. Exact container ID/Pod UID is checked before SIGKILL. Kubelet resumes and the test namespace and forwarding processes are removed                                            |
| Production abrupt loss and unknown host fencing | NOT RUN | This local proof does not establish production host loss, permanent node fencing or live Discord speech during an abrupt production failure                                                                                       |

The local cluster runs Kubernetes 1.32.0/containerd 1.7.24 on Linux ARM64; the
production cluster is Kubernetes 1.34.1/Linux AMD64. The guard was checked against
the deployed-version Kubernetes termination conversion contract. The negative
control exposed nullable unknown timestamps; parsing now retains that uncertainty
without blocking recovery of unrelated Pods. Test transport uses a loopback-only
NodePort so suspending kubelet does not itself cut the test socket. Startup and
replacement wait for the actual Service route, not merely a ready Pod. No Discord
credentials, live speech, providers or production data are used by this test.

## Production voice rollout — 2026-10-19

The later session and controlled-restart checks below extend this initial rollout
evidence. The human subsequently confirmed single-member audible playback after
the relay correction. Abrupt host-loss recovery remains unverified.

PASS: [initial web and voice deployment](deployment.md#initial-web-and-voice-verification--2026-10-19)
records the published/running image digests, healthy two-web/one-worker rollout,
authenticated and unauthorized control results, public responses/assets, and
successful relay-only browser entry/exit. The real worker exchanged ten packets
in each direction with an external TURN allocation. The one real browser test
session is REMOVED and both transport types have persistent closure receipts;
no synthetic player, provider, language or subtitle was seeded.

The release first exposed a missing ephemeral encryption key in its disposable
image test, then a Buildx lifecycle conflict. Private infra fixed both before
publication. The production probe exposed the host-network TURN identity rule;
its narrow policy correction was verified with actual traffic. Configuration,
secret values, addresses and operational release automation remain in infra.

PASS: authenticated human administrator setup subsequently saved the existing
authorized Discord source in ALL_CHANNEL mode and started it. At 01:59 UTC the
private control response was LISTENING, source generation 9, no failure reason
and no observed speakers. The form retains the encrypted credential without
returning it; a new normal browser listener established its audio connection.
The first start temporarily retried and the next start connected without code,
permission or network changes; the initial failure cause was not established.

PASS: one real member's audio reached the production worker after the human
joined the configured Discord channel. At 02:03 UTC the source still reported
LISTENING, generation 9, no failure reason, the correct member identity and 282
decoded frames. The first human attempt had no audible output while that account
was outside the voice channel. Audible playback was unconfirmed at that stage;
the later recovery report records the subsequent human confirmation. No voice
recording was retained.

NOT RUN: multiple-member behavior, provider quality, restricted/TLS relay paths,
mainland-China latency, capacity, native game behavior and disaster recovery.

## Production sessions and graceful worker recovery — 2026-10-19

These checks use normal production Chrome forms and the authenticated management
page. Database observations are read-only; no admission state, closure receipt or
player was seeded. Only the named verification listener was replaced or removed.

| Check                              | Result          | Evidence                                                                                                                                                                                                                                                                                          |
| ---------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nickname replacement               | PASS            | Generation 1 becomes REPLACED and the old page shows the specified notice. Its actual socket/media closure timestamps precede generation 2's first media admission. Reloading the old page does not re-enter                                                                                      |
| Current-session refresh            | PASS            | Generation 2 and its session ID survive refresh, with one open socket and one media connection. The browser requests a playback action; clicking the visible button clears the blocked-playback state                                                                                             |
| Administrator removal and re-entry | PASS            | Normal confirmation ends generation 2 with ADMINISTRATOR_REMOVED. The page returns to entry, the online list reaches zero and all transport receipts close. Explicit re-entry creates generation 3                                                                                                |
| Real subtitle window               | PASS            | Chrome opens a separate document showing the actual disabled-subtitle state. Session/socket/media records remain unchanged. Replacement closes the window, confirmed by the browser's window inventory and old-page state                                                                         |
| Persistent settings and ownership  | PASS            | Two normal GitOps worker replacements log child exit code 0 and persist exited-owner/source/media closure. A digest including the encrypted room credential is unchanged. Each new source starts after the prior owner exits                                                                      |
| Cross-node relay regression        | FAIL, then PASS | The first replacement lands on another node: Discord reconnects, but public-node TURN TCP allocation times out after 5 seconds and Chrome repeatedly renegotiates. The same pod reaches the existing internal Service, exchanging ten packets each way with an external public allocation         |
| Deployed correction and recovery   | PASS            | Private infra switches only the worker TURN destination to the existing Service and rolls the worker. The deployed relay probe passes ten packets each way. Chrome reconnects without a new listener or manual refresh; source generation 11 reports the correct member and 29 new decoded frames |
| Single-member audible playback     | PASS            | After recovery, the human confirmed hearing their own Discord voice through the production Babel webpage. This is a human listening result in addition to the transport and decoded-frame observations                                                                                            |

The final worker is healthy and the generation-3 listener remained connected for
the successful human listening check. Extra test pages and the PiP window are closed. The two web
replicas retain their process owners. No shared TURN service, key, public endpoint,
port or network permission was expanded. The final running image is unchanged;
the correction is private infrastructure configuration.

The single-member listening result does not establish simultaneous members,
live translated subtitles, background sound, AION2 fullscreen behavior, capacity,
or recovery after abrupt supervisor/container/host loss. Native desktop window
inspection failed, while browser access to the actual PiP document succeeded.

## Production snapshot restoration — 2026-10-19

PASS: the reusable private infra rehearsal was repeated against the current
production source `e5a7499ed7558e5d8ed34590053c0806b2480ccd` after migration 0012.
It reads the actual production database through the existing application role. A read-only exported
PostgreSQL snapshot supplies both the custom-format dump and independent table
digests. The production database and room settings are not modified.

The rehearsal restores the encrypted archive into a new local PostgreSQL
container using the production database image, encoding and locale. Restore uses
a generated non-superuser role; no production database URL is accepted as a
restore destination. The published web image runs as UID 1000 with a read-only
filesystem on an internal Docker network, without published ports or a voice
worker. It never attempts a Discord connection.

| Check                         | Result | Evidence                                                                                                                                                                                                                            |
| ----------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Consistent data and schema    | PASS   | All 20 application/migration tables, including three actual runtime Pod records, match the exported snapshot with their columns, constraints, indexes and sequence values; migration history contains 13 entries                    |
| Encryption and settings       | PASS   | The custom-format archive survives AES-256-GCM encryption/decryption. Room version 5, ALL_CHANNEL and running state survive; the existing protected key decrypts the one saved Discord credential and a different key is rejected   |
| Published runtime             | PASS   | Repeating its migrations changes no snapshot data. Lobby, liveness, readiness and player configuration return 200; unauthenticated management returns 401                                                                           |
| Unconfirmed transport records | PASS   | The restored three open process owners, their Pod bindings and one open socket/media/source receipt each remain unconfirmed after web startup. The new web owner shuts down cleanly; restoration supplies no invented close receipt |
| Isolation and cleanup         | PASS   | No ports are published, no voice worker is started, and only labelled rehearsal resources are removed. Temporary databases, encrypted archive, registry credentials and newly pulled image references are removed                   |
| Production continuity         | PASS   | Subsequent read-only inspection shows unchanged room settings, the same healthy web/voice pods with zero restarts, and Discord still LISTENING at source generation 22                                                              |

The current rehearsal completed in 37.3 seconds on local emulated Linux AMD64
with PostgreSQL 13.23. The earlier pre-Pod-recovery rehearsal covered 19 tables
and 12 migrations; the current run adds real Pod ownership to that evidence.

An earlier digest comparison differed only in migration-row ordering between
database platform variants. Production locale order was 10, 11, 12, 1, 2…;
byte order was 1, 10, 11, 12, 2…. The rehearsal uses explicit byte ordering for
digests and the production database image/locale for restoration. No missing
production rows or schema difference was found.

This proof uses the real stored data and current published release, extending
the earlier generated-fixture restore check. It does not establish durable backup
retention, restoration of production roles/grants, live failover, reconciliation
of later revocations, or fencing after abrupt host loss. The temporary backup key
is discarded; this rehearsal does not retain a usable disaster-recovery backup.
Provider/language tables are currently empty, so live provider recovery and
translation quality are not exercised. See [operations](operations.md#backup-and-restore-procedure).

## Optional character source probe — 2026-10-19

The public [homepage](https://aion2index.com/) returned HTTP 200 and
`text/html; charset=utf-8` to an identified Babel compatibility request. Its
actual HTML contains a GET search form with action `/search`, field `q`, and a
`region` field. Public profile links use paths such as `/c/as/israphel/kbbb`,
and the homepage and [about page](https://aion2index.com/about) identify the
dataset as AION 2 Global with Asia among its regions.

The source's [robots.txt](https://aion2index.com/robots.txt) returned HTTP 200
and disallows `/search` and `/api/` for all crawlers. Automated nickname lookup
was therefore stopped before sending a search request. Its result is **NOT RUN
(source access policy)**, not a successful query with no matches or an HTTP 403.
No character ID or server match is asserted. Enrichment needs a permitted data
path before implementation can be enabled; it must not affect nickname admission.

## Published-image rollback compatibility — 2026-10-19

PASS: the existing published-image check was repeated with the deployed recovery
release `e5a7499ed7558e5d8ed34590053c0806b2480ccd` and its preceding production
release `4b763079b5c07261ce64845d8c4c58121eb1edb6`. Immutable image digests and
OCI source labels were checked. It ran on local emulated Linux AMD64 with the
production PostgreSQL 13.23 image and generated fixture data.

Migrations advance from 12 to 13. After the current runtime saves changed room
settings and terminology, rollback and forward recovery preserve all 19
business/migration table digests; only legitimately changing process-owner rows
are excluded. The administrator cookie retains access with a valid signed test
Access identity, while missing cookie/assertion and forged identity remain
denied. Forward recovery reads the saved settings and retains the encrypted test
credential through a normal save. All four web starts reach readiness and stop
with exit 0; no runtime owner remains active afterward. The check passes without
skips and removes its isolated containers, credentials and downloaded images.

This proves published web/database compatibility after confirmed clean shutdown.
The Docker fixture supplies no Pod identity and starts no Discord worker. It
does not prove rolling an active managed Pod back to a version without admission
barriers, a production GitOps rollback, or live audio continuity. Follow the
[drain and rollback procedure](operations.md#release-rollback).

### Earlier scaffold compatibility check

The new `test:rollback:images` command exercises the actual published Linux AMD64
images for source `09bbb8bf88600df29edea0f0e63792aaa746129e` and
`bbe9fc204d61b37a46284581416504bc172cb46e`. Their immutable digests match the
two production release records. The check ran locally with CPU emulation and a
disposable PostgreSQL 13.23 container; no production version or data was changed.

| Check                                         | Result  | Evidence                                                                                                                                                                                                                                                    |
| --------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Published runtime and migration compatibility | PASS    | Each image's own migration runner and default web entry run under UID 1000, read-only, with capabilities dropped. Database ownership belongs to a role without superuser, database-creation or role-creation privileges                                     |
| Upgrade, rollback and forward recovery        | PASS    | Migration count advances from 1 to 12. Running the older migration runner on the upgraded database preserves all 12 records; returning to the current runner applies no duplicate migrations. All four web starts reach readiness and shut down with exit 0 |
| Stored configuration                          | PASS    | Independent digests for 18 business/migration tables match across rollback. Process-owner rows are excluded because each process legitimately creates its own incarnation; all current owners close on normal exit                                          |
| Restored application settings                 | PASS    | Current-image HTTP reads retain the configured room, terminology, empty provider/language lists and stopped state. A normal save retains the encrypted bot credential after forward recovery                                                                |
| Administrator access                          | PASS    | The original test administrator cookie remains valid with the verified test Access identity across both images. Missing cookie, missing assertion and forged assertion remain denied                                                                        |
| Live deployment rollback                      | NOT RUN | No production GitOps image change, active listener/media rollback or provider request was performed. The previous scaffold omits current features; operators must stop command delivery before considering that downgrade                                   |

The first run stopped with HTTP 415 because the older sign-in endpoint requires
JSON. The shared fixture now sends an explicit empty JSON object, preserving the
normal authentication route. Database digests are shared with the existing
backup/restore test instead of duplicating its storage comparison. No production
endpoint, authentication flag or image modification was introduced. See
[the rollback procedure](operations.md#release-rollback) for command inputs and
the remaining production checks.

Final `npm run ci:local` is PASS: 217 first-party source files, maximum 495 lines,
formatting, strict types, 18 tests, builds and built HTTP smoke. The management
and PostgreSQL backup/restore regressions also pass after the shared fixture
changes. Test/support changes total +404/-22 lines; tooling adds one command.
All rollback containers, temporary databases, registry credential directories and
images downloaded for this exercise were removed. The authorized Discord preview
remains active for its separate live speech check.

## Production web release — 2026-10-19

PR #1 merged as `bbe9fc204d61b37a46284581416504bc172cb46e`. The existing
private release workflow (run 39161245803) published this exact source and updated
only the web Deployment and migration Job image references. After a targeted
repository-cache refresh, ArgoCD observed the new Git revision and performed the
migration and rollout.

| Check                            | Result                    | Evidence                                                                                                                                                                                                                                               |
| -------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Release pipeline                 | PASS                      | Linux AMD64 self-hosted run: local-equivalent CI, 18 tests, ten real PostgreSQL tests, repeated migrations and non-root image smoke; publication and job cleanup succeed                                                                               |
| Production migration and rollout | PASS                      | Migration hook Succeeded; 12 applied migrations. ArgoCD Synced / Healthy; two new ready replicas, zero restarts, and both image digests match publication                                                                                              |
| Public application               | PASS                      | Lobby, player configuration, liveness, readiness and 19 frontend assets return 200. Real Chrome renders the updated lobby without console errors                                                                                                       |
| Administrator boundaries         | PASS                      | Public administrator page, nested page, management API and auth API redirect to Access. Direct origin requests without assertions, with email only or cookie only return 401; a forged assertion returns 403. Runtime Access key retrieval returns 200 |
| Sensitive configuration          | PASS                      | A check inside the running pod compares five configured sensitive values against the HTML, public configuration and 19 assets: zero matches. Values never leave that process in the report                                                             |
| Configuration and ownership      | PASS                      | Both web runtime owners are registered. No production listeners, provider configurations or languages were seeded. Nickname entry is available; the source remains UNCONFIGURED and languages remain empty                                             |
| Live production commands         | WAITING FOR CONFIGURATION | Voice worker, private control routing, public TURN, pool budgets, real provider configuration and live Discord-to-browser speech remain outstanding                                                                                                    |
| Operational acceptance           | NOT RUN                   | Authenticated human administrator use, capacity, supervisor/host-loss recovery, production restore and release rollback are not established by this release                                                                                            |

The default Python HTTP user agent received Cloudflare 1010. The real Chrome
check and HTTP probes with a browser user agent passed; no Cloudflare policy was
changed. These are web deployment and access-boundary checks, not proof of audio,
subtitles, game-window behavior or production disaster recovery.
See [deployment details](deployment.md) for the immutable source and digest.

## Actual PostgreSQL backup restoration — 2026-10-19

The restore rehearsal uses real `pg_dump -Fc` and `pg_restore` with matching
server/tool major versions. Every source and destination is a disposable local
database. Provider responses, audio and credentials are synthetic fixtures; no
production data or live provider service is involved.

| Check                                 | Result  | Evidence                                                                                                                                                                                                                                                           |
| ------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| PostgreSQL 13 and 16                  | PASS    | `test:restore:db` passes on both server majors. Each run dumps a live state and a normally stopped state, then restores each into a separate empty database                                                                                                        |
| Consistent full storage copy          | PASS    | A shared exported PostgreSQL snapshot supplies the dump and independent per-table digests. All 19 public/migration tables match exactly after restore; rerunning migrations preserves those digests                                                                |
| Restored application                  | PASS    | Actual web/worker processes reach readiness and reproduce room/provider/history/terminology/language-validation reads. The previous administrator cookie remains usable with verified Access, and cookie-only access is denied                                     |
| Credential recovery and stopped state | PASS    | A stopped room stays STOPPED. Retaining room/provider credentials succeeds with the original protected key; a wrong key cannot save the retained room credential or alter its version                                                                              |
| Ended listener                        | PASS    | A listener that left before the stopped-state dump remains denied with HTTP 410 after restoration. A fresh entry reuses the nickname with a higher generation                                                                                                      |
| Running-state snapshot                | PASS    | An actually open socket is captured in the live dump. After restoration, its receipt remains unconfirmed and duplicate-nickname entry remains JOINING. An unrelated nickname becomes ACTIVE, proving the block is scoped rather than general worker unavailability |
| Production disaster recovery          | NOT RUN | Production backup storage/encryption, later revocation history, old-service fencing, orchestration receipts and release rollback remain separate gates                                                                                                             |

Local CI is PASS: `npm run ci:local` checked 214 first-party sources, maximum
495 lines, formatting, strict types, 18 tests, builds and built HTTP smoke.
The separate PostgreSQL 13 regression is PASS: ten database cases and both actual
worker/web process crash-recovery cases. This rehearsal uses the disposable
database owner; production ownership and role grants were not restored or tested.

The first fixture run used a nonexistent provider-detail GET route and stopped
with 404. The fixture now reads the supported provider-list API; no production
route was added. Terminal-state inspection uses the application's REMOVED state
and the actual socket close event before making the stopped-state backup.
The test owns dump/restore integrity and application behavior after restoration;
existing suites retain provider protocol, cryptographic corruption and transport
revocation ownership. No production test endpoint or fake close receipt was added.
Temporary databases, mode-0600 dumps, the PostgreSQL 13 container and its newly
pulled image were removed. The separate live Discord fixture remains active.
Production/tooling adds one command line; tests and test support total +508/-11
lines. Application runtime behavior is unchanged by this rehearsal.

## Database connection budgeting — 2026-10-19

Web and voice runtimes now honor explicit per-pool limits. Each supervisor uses
one connection; the worker retains independent media, source-control and subtitle
pools. Invalid settings fail configured production startup. Default runtime pool
sizes remain 10, so operators must account for replicas, rolling updates and
maintenance connections before deployment. See [operations](operations.md#database-connection-budget).

| Check                                 | Result         | Evidence                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Baseline regression                   | FAIL, expected | With both configured limits set to 2, the old build opened 11 web and 22 worker PostgreSQL sessions while requests were blocked on real tables. It also stayed running with an invalid web pool size of 0                                                                                                                     |
| Configured budgets and queue recovery | PASS           | `test:pools:db`: 36 concurrent public/private HTTP requests, actual PostgreSQL lock waits and session counts. The final build peaks at 3 web and 6 worker sessions, within budgets of 3 and 7 including supervisors. Releasing the locks lets every request succeed; service shutdown releases every labeled database session |
| Invalid configuration                 | PASS           | Actual production entry points exit 1 for zero, fractional and nonnumeric web limits, and for a worker pool of 1, which cannot support both a dedicated source-control session and ongoing queries                                                                                                                            |
| Local CI                              | PASS           | `npm run ci:local`: 212 first-party source files, maximum 495 lines, formatting, strict types, 18 tests, builds and built HTTP smoke                                                                                                                                                                                          |
| Restricted-pool regressions           | PASS           | Both runtime settings set to 2: database, HTTP, player WebSocket, media, management, provider, sample, terminology, language, process-recovery and subtitle-transport suites all pass against isolated PostgreSQL                                                                                                             |
| Production application                | NOT RUN        | Existing production web and TURN readiness was inspected read-only. The new pool settings and voice runtime have not been deployed; no production connection limit or credential was changed                                                                                                                                  |

The new test owns the process-environment and actual connection-usage contract.
It does not inspect private pool fields or add a production test endpoint. Two
worker pools are saturated concurrently while source polling continues; it is not
live Discord reception or a player-capacity benchmark. Existing process and
application suites retain ownership of authorization and physical-close behavior.
Production/tooling changes total +45/-9 lines; tests and test support total
+158/-1. Temporary databases and processes are removed after verification; the
separate authorized Discord preview remains active. No release was performed.

## Confirmed web-player process recovery — 2026-10-19

Both production services now use the shared `@babel/processes` supervisor. Each
player socket registers its process owner while holding the owner's row lock.
Only an observed child exit permits scoped cleanup and a new incarnation. Legacy
rows without an owner and owners lost with their supervisor remain unconfirmed.
The production web entry is now `apps/web/.output/server/supervisor.mjs`; migration
0011 adds nullable player ownership without inventing an identity for old rows.

| Check                     | Result  | Evidence                                                                                                                                                                                                                                                                  |
| ------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local CI                  | PASS    | Final `npm run ci:local`: 211 first-party sources, maximum 495 lines; formatting, strict types including both runtime wrappers, 18 tests, builds and built HTTP smoke                                                                                                     |
| Database ownership        | PASS    | Ten `test:db` cases in disposable PostgreSQL. Owned player registrations close with the confirmed owner; legacy rows stay open with null ownership; an exited owner cannot register another player connection                                                             |
| Actual process recovery   | PASS    | Final `test:recovery:db` passes both worker and web regressions. Real web SIGKILL closes the socket, persists its receipt and restarts automatically; reconnect retains the session ID and nickname generation                                                            |
| Scoped revocation         | PASS    | The same listener's socket on another web process survives the first crash. A locked receipt keeps nickname replacement JOINING until persistence succeeds; obsolete credentials receive only the terminal state, and an unrelated listener remains connected             |
| Normal shutdown           | PASS    | Actual SIGTERM sends close code 1012 and persists closure. This assertion failed with code 1006 before signal-time socket shutdown was added                                                                                                                              |
| Linux ARM64 images        | PASS    | Rebuilt web and worker images run as UID 1000, read-only, with capabilities dropped and no-new-privileges. Actual container WebSocket SIGKILL, receipt, same-identity reconnect, Access denial and normal SIGTERM exit 0 pass; normal socket close is 1012                |
| Development runtime       | PASS    | An isolated Nuxt development process registers a unique owner, reaches readiness and serves an authorized player socket. Missing/forged Access assertions remain denied. Development hard-crash recovery is deliberately not claimed                                      |
| Application regression    | PASS    | After the final build, isolated `test:db`, `test:http:db`, `test:ws:db`, `test:media:db`, `test:management:db`, `test:providers:db`, `test:samples:db`, `test:terms:db` and `test:languages:db` all pass                                                                  |
| Subtitle transport        | PASS    | Final `test:subtitles:db` passes real registered player delivery, independent original audio, authorization and stream cancellation using loopback providers                                                                                                              |
| Integrated Discord speech | NOT RUN | The separate authorized preview remains LISTENING, but its current generation still records zero speakers/frames and the real browser's audio energy is zero. Discord currently shows only the bot in the test channel. Earlier isolated DAVE speech is separate evidence |
| Supervisor/host recovery  | NOT RUN | Unknown owners after parent/container/host loss stay fail-closed. Multi-worker routing, production deployment and live Discord-to-browser speech acceptance remain outstanding                                                                                            |

The new WebSocket crash regression failed before supervision because its durable
registration never closed after the OS killed the process. Its final form also
protects other-process ownership, delayed receipts, replaced credentials and
normal shutdown. The existing database case owns storage fencing; it is not
presented as physical transport proof. No test-only production endpoint was added.

An early reconnect check used liveness while asynchronous Nitro initialization
was still running; the fixture now waits for readiness when a database is
configured. A development fixture initially omitted Access configuration and
correctly received 503; after supplying the normal test configuration, access
denial checks pass. One language regression failed during a concurrent output
rebuild; a stable-build retry passed. The cause of that initial startup failure
was not established from the suppressed server logs.

The existing five-case Coturn networking suite passed before the final web
shutdown adjustment. It covers real UDP/TCP/TLS relay, fallback, expiry, renewal,
invalid settings and bounded UDP allocation; it does not establish public-network
reachability. No release, production migration or deployment was performed.

Production/tooling changes total +268/-53 lines; tests and test support total
+254/-6, excluding documentation, generated migrations and the lockfile. The
disposable databases, containers, image tags and development processes were
removed; the separate active Discord/browser fixture remains available.

## Confirmed runtime crash recovery — 2026-10-19

A worker supervisor now observes its own child process exiting, persists scoped
media/source closure and then starts a new incarnation. Owner-row locks fence
late registration transactions. This covers child-runtime crashes while the
supervisor survives; whole-supervisor/container/host recovery remains unfinished.
See [worker recovery](worker-recovery.md).

| Check                   | Result  | Evidence                                                                                                                                                                                                                                                                                                                                      |
| ----------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local CI                | PASS    | Final `npm run ci:local`: 204 first-party source files, maximum 495 lines; formatting, strict types, 18 tests, web/worker/migration builds and built HTTP smoke                                                                                                                                                                               |
| Database ownership      | PASS    | `npm run test:db`: ten tests against an isolated disposable database. Exit waits for in-flight registration; terminated IDs reject media/source claims and re-registration; new source generation survives repeated old-owner confirmation                                                                                                    |
| Real process crash      | PASS    | `test:recovery:db`: actual ICE/DTLS peers, child SIGKILL, independently observed UDP release, automatic same-listener recovery, obsolete negotiation rejection and another runtime's surviving peer                                                                                                                                           |
| Blocked receipt         | PASS    | A real PostgreSQL row lock prevents exit persistence. The bounded query times out and retries; readiness remains unavailable until the receipt can commit                                                                                                                                                                                     |
| Linux ARM64 packaging   | PASS    | Built Docker worker runs as UID 1000 on a read-only filesystem with all capabilities dropped and no-new-privileges. Real child SIGKILL releases its UDP sockets, persists closure and restarts; same-listener negotiation resumes. Supervisor SIGTERM exits 0 and closes the fresh registration. This is not container-to-browser audio proof |
| Media and subtitles     | PASS    | Existing `test:media:db` verifies native Opus publication, scoped retirement, revocation, concurrent recovery and graceful supervisor restart. `test:subtitles:db` passes actual registered player delivery with loopback providers                                                                                                           |
| Media networking        | PASS    | Final `test:network:db`: all five Coturn/application checks pass, including UDP/TCP/TLS, fallback, real expiry, renewal, untrusted TLS, invalid startup, failed relay authentication and bounded UDP allocation                                                                                                                               |
| Wider crash recovery    | NOT RUN | Unknown owners after supervisor/container/host loss remain fail-closed. Web-owned player WebSocket orphan recovery and multi-worker routing remain unfinished                                                                                                                                                                                 |
| Fresh integrated speech | NOT RUN | Existing authorized Discord test is preserved; no new integrated speech frames were observed during this change. No live Discord crash/rejoin acceptance is claimed                                                                                                                                                                           |

The new process regression failed before the repair: the OS released the killed
worker's UDP sockets, but its persistent registration never closed. It passes
with supervision and durable reconciliation. An initial network rerun also
caught a changed generic startup diagnostic; the existing non-secret message was
restored, the worker rebuilt, and all five checks passed. An initial strict test
type error was corrected to use PostgreSQL's `PoolClient` type.

Recovery production/tooling changes total +323/-64 lines; tests and test support
total +473/-12 lines, excluding generated migrations and documentation.

Test databases, relay containers and the temporary image-check container were
removed. The active Discord preview remains separate. No production migration,
release or deployment was performed in this change.

## Explicit media networking — 2026-10-19

STUN/TURN configuration, independent temporary worker/browser credentials,
credential expiry and browser renewal are implemented. See
[media networking](media-network.md). This is local transport evidence; production
worker routing and real player-network acceptance remain unfinished.

| Check                                | Status  | Evidence                                                                                                                                                                                                                                                                                                  |
| ------------------------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local CI                             | PASS    | `npm run ci:local`: 197 source files, maximum 495 lines, formatting, strict types, 18 tests, builds and built HTTP smoke                                                                                                                                                                                  |
| Real relay transport                 | PASS    | Pinned Coturn 4.18.0-r0, real player HTTP authorization/private control and native Opus decoding. UDP, TCP, TLS and UDP-to-TCP fallback select relay candidates at both ends and decode nonzero audio                                                                                                     |
| Credential lifetime                  | PASS    | With a 60-second lifetime, publication stops, the actual peer closes and its close receipt persists. A subsequent attempt retains the listener generation and obtains different credentials. Coturn rejects expired credentials with actual 401; fresh credentials allocate through the same request path |
| TLS and invalid settings             | PASS    | TLS succeeds with the fixture CA trusted only in the test child; a separate process with no trust rejects it. Incomplete credentials, invalid URLs, unsafe lifetime and incomplete port configuration fail actual worker startup with a generic message                                                   |
| Relay authentication failure         | PASS    | A reachable Coturn with a mismatched secret returns no usable offer: Babel responds 503, reveals no relay credential and persists actual negotiation closure                                                                                                                                              |
| Direct/STUN port configuration       | PASS    | Two simultaneous authorized peers gather actual STUN candidates, use distinct ports in the configured local UDP range, decode audio and release their OS sockets after closure                                                                                                                            |
| Chrome UDP/TCP and renewal           | PASS    | Real Chrome stats show relay at both ends, UDP/TCP relay protocols and nonzero audio energy. TCP completes multiple renewals with one open peer and one audio element; database evidence retains one session and one nickname generation                                                                  |
| Existing media and subtitle delivery | PASS    | Real publication/admission/replacement/recovery suite passes. Subtitle suite passes independently and in a nested disposable database. Teardown initially triggered PostgreSQL `57P01`; the fixture now waits for server-side disconnection and drops its database without FORCE                          |
| Public network and deployment        | NOT RUN | Public NAT/TURN routes, China mainland players, production TLS/browser trust, native AMD64 relay performance and end-to-end Discord speech latency                                                                                                                                                        |

The first isolated relay probe advertised host loopback from Docker. Allocation
succeeded, but Coturn rejected relay permissions. The corrected fixture relays
both endpoints within its Docker network, without exposing relay ports or enabling
loopback-peer exceptions. An initial expiry assertion observed only a Werift
timeout: its integrity guard drops unsigned post-authentication errors. The final
check reads the real TURN error response and requires a fresh-credential positive
control, so network failure cannot count as authentication denial.

Two runs exposed a test teardown race: `pg-pool.end()` removes clients from its
inventory before their socket-close callbacks finish. Immediate `DROP DATABASE
... WITH (FORCE)` could therefore terminate a still-closing client with `57P01`.
The shared fixture now observes zero connections in `pg_stat_activity` before a
normal database drop. No production database lifecycle behavior was changed.

Default host-only networking now uses ICE-lite. Inspection of the exact Werift
dependency showed that an empty `iceServers` list alone still selected its built-in
Google STUN fallback; the earlier “no implicit external STUN” statement was not
true for that previous configuration. The current configuration suppresses that
fallback. Existing direct admission and subtitle transport checks pass with it.

The test-authoring gate assigns the new suite ownership of actual relay, lifetime,
TLS and port-binding contracts; existing tests retain application replacement and
subtitle ordering ownership. No production test endpoint or TLS bypass was added.
Temporary relay containers, generated secrets/certificates, browser previews and
their databases are removed after use. The separate live Discord/browser test
remains available for a new authorized speech sample. No deployment is claimed.

## Authorized shared subtitle delivery — 2026-10-19

Per-member decoded PCM now feeds shared recognition and output-language
translation independently of original playback. Private HTTP streams relay
current authorized results through the existing player WebSocket to the main
page and PiP. Language activation requires current sample proof and worker
readiness. Fresh installations still have no enabled languages or credentials.

| Check                                       | Result  | Evidence                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local CI                                    | PASS    | `npm run ci:local`: 191 first-party source files, maximum 495 lines; formatting, strict types, 18 tests, web/worker/migration builds and HTTP smoke                                                                                                                                                               |
| Actual subtitle transport                   | PASS    | `test:subtitles:db`: built web, private NDJSON HTTP, registered player WebSockets, independent disposable PostgreSQL and loopback provider protocols. Three listeners share one recognition connection and two translation requests for two languages                                                             |
| Independent sources and stale work          | PASS    | Nonzero synthetic stereo PCM reaches separate mono recognition connections at 48 kHz. Same display names retain different member IDs. New listeners receive no prior work; language/source/provider replacement discards late results                                                                             |
| Runtime configuration and release           | PASS    | A saved credential replacement takes effect without deployment and preserves recognition; disabling all languages updates public configuration, closes actual recognition sockets and prevents held translations from delivery                                                                                    |
| Original audio and nickname replacement     | PASS    | Actual WebRTC receiver keeps receiving packets during held translation and quota failure. Same-nickname replacement waits for the old player socket and real media UDP ports to close; old credentials receive no subtitles                                                                                       |
| Display ordering regression                 | PASS    | A late subtitle revived a stopped source before the fix; the owner-boundary test fails with `1 !== 0` before the source-retirement fence and passes afterward. Other checks cover revisions, stream/configuration ordering and translation completion order                                                       |
| Database and built API regressions          | PASS    | `test:db` (nine tests), HTTP, WebSocket, media, management, providers, samples, terminology and language suites pass in a separate disposable database; no live-test room data changed                                                                                                                            |
| Browser main page and PiP controls          | PASS    | Chrome/macOS displays two synthetic sources, clears old language on switch, retains selected language on quota failure, clears disabled subtitles and retains connected media. PiP opens/closes through normal controls; receipts show one player socket and one media peer in total; no captured warnings/errors |
| Native PiP pixels and live provider quality | NOT RUN | Mac locked during native window inspection. Synthetic provider responses do not prove recognition/translation quality, live latency, native PiP contents or game behavior                                                                                                                                         |
| Integrated Discord speech                   | NOT RUN | Earlier isolated DAVE speech/rejoin passed. The application listener is connected but the pending new sample still has zero speakers/frames and browser signal energy zero; silence is not spoken-audio proof                                                                                                     |

All new protocol inputs and translations are explicitly synthetic test fixtures;
there is no production synthetic-input endpoint or fabricated activation receipt.
The integration test owns authentication, transport, cancellation and physical
closure. The display reducer owns UI ordering; provider tests retain the queue
and revision contracts. Temporary subtitle databases/servers were removed after
verification. The separate Discord test remains open for the requested speech.
No release or deployment was performed in this change.

## Original-audio worker integration — 2026-10-19

The worker now connects configured Discord voice sources, independently decodes
members and publishes bounded mixed playback over the existing revocable media
transport. Start requests, source status and actual member frame counts are
available in administration. Live provider subtitles and full product acceptance
remain incomplete.

| Check                                  | Result  | Evidence                                                                                                                                                                                                                                                                           |
| -------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local CI                               | PASS    | `npm run ci:local`; 179 first-party source files, largest 495 lines; formatting, strict types, 16 tests, production builds and HTTP smoke                                                                                                                                          |
| Migration and ownership                | PASS    | Migration 0009 applied to disposable PostgreSQL 16; `test:db` passes nine tests including actual ownership-session termination, duplicate controller exclusion, unconfirmed-owner refusal and persisted start/stop                                                                 |
| Mixer                                  | PASS    | Native Opus output independently decoded: 48 kHz stereo/960 samples per channel, separate speaker channels, 10 ms input assembly, pause preservation, 100 ms backlog bound and cessation after permission loss/close                                                               |
| Publication and source retirement      | PASS    | Actual WebRTC peers receive nonzero synthetic PCM only in the correct room. Source retirement releases real UDP sockets, persists close receipts, fences a pending offer held on the real nickname lock, and permits the same listener to reconnect                                |
| Built application regressions          | PASS    | `test:management:db`, `test:media:db`, `test:http:db` and `test:ws:db`; authenticated start/status boundaries, same-origin denial, old-credential refusal, replacement, concurrent recovery and graceful media-worker restart                                                      |
| Linux ARM64 native boundary tests      | PASS    | Five bundled source-boundary tests run inside the Node 24.18.0/Alpine worker image as UID 1000 on a read-only filesystem: native mixing, PostgreSQL ownership and actual local WebRTC source retirement. Initial Opus compilation failed; the ARM64 declaration macro corrected it |
| Linux AMD64 source-boundary tests      | PASS    | The final AMD64/Alpine image passes the same five native decoding, ownership and actual local WebRTC tests under Docker emulation on the ARM64 host. This is architecture compatibility evidence, not native AMD64 performance or live Discord receipt.                            |
| Worker runtime packaging               | PASS    | The final ARM64 and emulated AMD64 images run as UID 1000 with a read-only filesystem, no capabilities and no-new-privileges. Built web entry, authenticated offer/close, persisted transport closure and SIGTERM exit 0 pass; this does not establish container-to-browser ICE.   |
| Worker dependency audit                | PASS    | The Opus installer brought tar 6.2.1; root override and refreshed lock resolve 7.5.22. Actual installer resolution is checked and worker-only production npm audit reports zero findings. Broader workspace toolchain advisories are outside this worker-only result               |
| Live application connection            | PASS    | Real encrypted bot configuration saved through authenticated local management API; start request reaches LISTENING and a real Chrome listener receives Opus silence with one audio element playing and no capture request                                                          |
| Live source stop/restart               | PASS    | Browser management stop reaches STOPPED with no open source receipt; start advances source generation from 4 to 6 and rejoins Discord. The existing Chrome listener replaces its closed peer, resumes real Opus receipt and retains one audio element and the original entry time  |
| Live application speech                | NOT RUN | Browser connection and silence are not proof of spoken audio. A further authorized sample is requested after the integrated receiver becomes ready                                                                                                                                 |
| Multi-member and production acceptance | NOT RUN | Simultaneous speakers, matching nicknames, member re-entry, Go Live, native AMD64 performance, Linux live reception, production networking, background/game/PiP behavior and end-to-end latency/capacity remain open                                                               |

The new mixer and publication tests own signal conversion and source retirement;
the existing media suite continues to own HTTP admission and nickname revocation.
Ownership tests exercise real PostgreSQL locks but do not simulate or claim
physical Discord-close receipts. See [original audio](original-audio.md).

## Configurable Discord capture scope — 2026-10-19 (historical)

The administrator can select specific Discord members or every speaking channel
member. All-channel configuration needs no commander IDs. The existing selected
scope is the migration default, and changing scope stops the desired source and
advances its generation. Actual speaker discovery and audio publication remain
unfinished; this change does not claim a live receiving worker.

| Check                                       | Status  | Evidence                                                                                                                                                                                                                                                |
| ------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local CI                                    | PASS    | `npm run ci:local`; 166 source files, maximum 494 lines, strict types, 14 tests, web/worker/migration builds and HTTP smoke                                                                                                                             |
| Migration and database regression           | PASS    | Migration 0008 applied to disposable PostgreSQL 16; `npm run test:db` passes seven tests                                                                                                                                                                |
| Capture scope through built management HTTP | PASS    | `npm run test:management:db`: selected default, all-channel completeness with no member IDs, invalid mode rejection, scope-change stop/generation, unchanged generation on rename, incomplete empty selected list and persistence across server restart |
| Browser configuration                       | PASS    | Chrome/macOS: all-channel save and refresh retain the mode and hide the ID field; keyboard switching restores the selected-member field; reloading saved state restores all-channel; no captured warning/error entries                                  |
| Bot identity and guild installation         | PASS    | Credential stays in ignored mode-0600 `.env`; official bot API confirms the expected identity, installed test guild and selected private voice channel                                                                                                  |
| Isolated native candidate loading           | PASS    | Node 24/macOS arm64 loads `@discordjs/voice` 0.19.2 with DAVE, `discord.js` 14.27.0 and `@discordjs/opus` 0.10.0; a known Opus silence packet decodes to 3,840 PCM bytes; natural exit 0                                                                |
| Private-channel access                      | PASS    | Approved browser grant is saved; official bot API confirms a member override with only ViewChannel and Connect (allow 1049600, deny 0)                                                                                                                  |
| Voice transport connection                  | PASS    | Isolated bot with Guilds and GuildVoiceStates intents reaches Ready with self-mute enabled and self-deafen disabled; DAVE protocol 1 completes a ready group session after an authorized member joins                                                   |
| Live DAVE and independent decoding          | PASS    | Real member audio: 1,129 packets decoded to 48 kHz stereo signed-16 PCM, 884 nonzero frames, peak 16,904; every decoded frame observed DAVE protocol 1 ready; zero decoder or voice errors                                                              |
| Rejoin and native cleanup                   | PASS    | First receiver closes and exits 0; a fresh receiver rejoins with a member present and decodes 62 DAVE frames, 53 nonzero frames, peak 1,156, zero errors; second receiver also closes and exits 0                                                       |
| Multiple sources and application delivery   | NOT RUN | One real member was observed. Simultaneous users, identical nicknames, member re-entry, Go Live audio, Linux live reception and application/browser original-audio delivery remain integration gates                                                    |

`design.md` and `GOAL.md` are synchronized with the requested all-channel mode and
identity limits: one member's locally mixed microphone/game/music is one source.
The existing built HTTP suite owns the new persisted contract; no parallel unit
suite or test-only production seam was introduced. Private fixture IDs, token,
probe dependencies and screenshots remain in ignored local task files. No release
or deployment was made.

## Revocable media admission — 2026-10-19 (historical)

The application now uses Werift 0.25.1 for authenticated, receive-only WebRTC.
The worker registers each negotiation under the global nickname lock, closes
actual peers before acknowledging replacement and rejects obsolete credentials.
The production audio track is empty: Discord reception and PCM publication remain
unfinished. No synthetic source or fake transport acknowledgement was added to
the application. See [media admission](media-admission.md) for configuration.

| Check                                      | Status                    | Evidence                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------ | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local CI                                   | PASS                      | `npm run ci:local`; 166 first-party source files, maximum 494 lines, strict types, 14 tests, web/worker/migration builds and HTTP smoke                                                                                                                                                                    |
| Migration 0007 and database regressions    | PASS                      | Applied media registration migration to disposable PostgreSQL 16; `test:db` passes seven tests; `test:http:db`, `test:ws:db` and `test:management:db` pass against built servers                                                                                                                           |
| Real media admission                       | PASS                      | `test:media:db` uses two built web processes, the real worker and actual ICE/DTLS peers; receive-only negotiation connects, unauthorized private control returns 401, invalid listener credentials return 401 and foreign origins return 403                                                               |
| Actual closure and replacement             | PASS                      | OS UDP binds independently prove candidate sockets occupied before close and released afterward. A held database close receipt keeps replacement JOINING even after socket release; both media and player socket closure are required                                                                      |
| In-flight admission and old credentials    | PASS                      | Replacement queued before an old offer on the nickname lock makes that offer return 410 without inserting a media registration. The replacement obtains an actual connected peer; old credentials cannot reopen media                                                                                      |
| Reconnect ordering                         | PASS                      | Same-ID open offer is idempotent; obsolete attempts/IDs return 409 without closing the newer peer. Three overlapping recoveries with delayed close persistence initially failed, then passed after closing only earlier attempts; one actual peer survives                                                 |
| Scope, subscription and restart            | PASS                      | Delayed old-generation revocation leaves the current peer intact. Null-language update preserves identity and occupied sockets. Graceful worker restart closes old sockets/receipts and reconnects the same listener under a new worker owner                                                              |
| Linux arm64                                | PASS                      | Same actual media suite, including overlapping recovery, passes on Node 24.18.0/Alpine as user `node` in the disposable PostgreSQL container network namespace                                                                                                                                             |
| Worker runtime image                       | PASS                      | `voice-worker` target runs as UID 1000 with a read-only filesystem, all capabilities dropped and no-new-privileges. Actual web entry becomes ACTIVE, offer/close persist a real receipt, private readiness is authenticated and SIGTERM exits 0. This packaging check does not claim host-to-container ICE |
| Browser media lifecycle                    | PASS                      | Chrome/macOS: connected peer, mute toggle, refresh retains the same listener/generation with one open media row; PiP open/close adds no media row; second entry replaces the first, old-page refresh stays at entry, and explicit leave leaves no open media rows                                          |
| Browser layout and errors                  | PASS                      | New controls fit a 320 px document/viewport without horizontal overflow; default viewport restored; no captured warnings/errors in either test tab                                                                                                                                                         |
| Discord credential and guild discovery     | WAITING FOR CONFIGURATION | Ignored mode-0600 `.env` credential returns the expected bot identity and HTTP 200. Guild lookup still returns an empty list; installation, voice channel and commander selection are pending                                                                                                              |
| Hard crashes and production routing        | NOT RUN                   | Unknown transport owners remain fail-closed. Confirmed orphan recovery, multiple-worker routing, exclusive guild control, public ICE/TURN, Linux amd64 and actual player networks are unfinished                                                                                                           |
| Original audio and full product acceptance | NOT RUN                   | No Discord/DAVE receipt, per-commander PCM publication, live provider quality, authorized player subtitles, native PiP pixel/closure proof, background audio, AION2 display modes or latency/capacity evidence                                                                                             |

The new media suite owns real admission and transport lifecycle at the built HTTP
boundary. Existing database tests continue to own transactional behavior with
controlled transport ports; the candidate harness owns synthetic decoding and
native runtime compatibility. `design.md` and `GOAL.md` remain byte-identical.
No release or production deployment was made. Local evidence and credentials
stay in ignored task files; source/history contain no real secrets.
Owned browser previews, test processes, containers, volumes, networks and local
image tags were removed. The unmerged worktree and its local credential remain
preserved.

## Isolated media compatibility checks — 2026-10-18 (historical)

Candidate SDKs now have a separately installed validation harness. Application
dependencies and behavior are unchanged: the worker remains stopped, listeners
remain JOINING, and live Discord original audio is not available.

| Check                                                                               | Status                    | Evidence                                                                                                                                                                                                                                          |
| ----------------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local CI                                                                            | PASS                      | `npm run ci:local`; 155 first-party source files, maximum 494 lines, strict types, 14 tests, production builds and HTTP smoke                                                                                                                     |
| Werift synthetic RTP and sender shutdown                                            | PASS                      | Node 24.18.0 / macOS arm64; at least 50 Opus packets and 9,533 payload bytes received over actual peers. Closing only the sender stops further reception; source and receiver remain active during observation; child exits naturally with code 0 |
| Browser decoding and shutdown                                                       | PASS                      | Chrome receives 3,855 packets / 846,815 bytes; decoded RMS peak 0.06296. Server close stops packets, RMS returns to zero, and replaying the closed answer receives 404. One muted audio element; no captured browser warnings/errors              |
| Failed-source negative control                                                      | PASS                      | An unavailable FFmpeg executable makes the real transport check fail at `receive-rtp`, exit 1, without a timeout; no synthetic success is supplied                                                                                                |
| Native wrtc cleanup                                                                 | FAIL                      | `@roamhq/wrtc` 0.10.0 creates/stops a native audio track, then terminates with SIGSEGV on macOS arm64. The parent correctly reports FAIL despite the stop call completing                                                                         |
| LiveKit synthetic media and removal                                                 | PASS                      | Server 1.13.10 / native SDK 1.1.0 / server SDK 2.19.1 on Linux arm64: 137 decoded frames, peak sample 705; RemoveParticipant emits client disconnection and the server list confirms absence; native cleanup completes                            |
| LiveKit old-token revocation                                                        | FAIL                      | The exact unexpired listener token reconnects after removal; the isolated command exits 1 with `oldTokenRejoined: true`. No admission gateway is implemented or claimed                                                                           |
| Discord REST access and guild discovery                                             | WAITING FOR CONFIGURATION | Bot token remains in ignored mode-0600 `.env`; authenticated guild lookup returns 200 and an empty list. Installation, voice channel and commander selection are pending                                                                          |
| Babel credential revocation, live Discord, deployment transport and player networks | NOT RUN                   | The probes do not enter application sessions, authorize real command delivery, test DAVE or prove TURN/network/game behavior                                                                                                                      |

See [media compatibility](media-compatibility.md) for exact versions, reproduction
commands, platform limits and selection implications. No production media SDK was
added. The harness uses identified synthetic audio and isolated fixture credentials.
Temporary browser/encoder processes and both experimental Docker networks were
removed; the unmerged implementation worktree and local credential remain preserved.

## Player subtitle window and Discord credential check — 2026-10-18 (historical)

The player panel now owns a feature-detected Document PiP presentation with shared
reactive status and text size. It is a status window until authorized live
subtitles are connected; this does not establish the full PiP/audio acceptance gate.

| Check                                      | Status                    | Evidence                                                                                                                                                                      |
| ------------------------------------------ | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local CI                                   | PASS                      | `npm run ci:local`; 149 source files, maximum 494 lines, strict types, 14 existing tests, production builds and HTTP smoke                                                    |
| Browser open/close and keyboard activation | PASS                      | Built app in Chrome on macOS: click and Enter complete `requestWindow`, owner control changes to close, and closing returns to the open control without ending the listener   |
| Shared listener identity                   | PASS                      | Real PostgreSQL retains one current listener generation and one open socket after opening/closing PiP; no separate listener entry is created                                  |
| Text size and narrow layout                | PASS                      | Main-page extra-large status computes to 32 px; complete controls fit 320 px; no captured browser warnings/errors                                                             |
| Replacement and explicit exit UI           | PASS                      | Another actual browser entry replaces the old generation, displays the required terminal message and removes its listener panel; explicit leave also removes the panel        |
| Native PiP rendering and physical close    | NOT RUN                   | Native-app capture failed; browser read-only DOM inspection cannot access the separate PiP document. Main-page lifecycle state alone is not proof of native pixels or closure |
| Live subtitles, background audio and AION2 | NOT RUN                   | No live source/media adapter or authorized player subtitle delivery; no actual game/display-mode or player-network test                                                       |
| Discord credential                         | PASS                      | User-generated bot token saved only in ignored local `.env` with mode 0600; Discord `GET /users/@me` returns 200 and confirms the dedicated bot identity                      |
| Discord guild/voice receive                | WAITING FOR CONFIGURATION | `GET /users/@me/guilds` returns 200 with an empty list; bot installation, target voice channel and commander selection are pending                                            |

No credentials are included in source, this report or browser screenshots. No
production deployment was made. See [PiP implementation and limits](picture-in-picture.md).

## Output-language configuration and validation — 2026-10-18 (historical)

Administrators can prepare language paths, select service configurations and term
policy, order languages, choose a default, and persist sample validation against
the exact revisions used. The player language list remains empty and activation
fails closed; live worker and player subtitle delivery are still unfinished.

| Check                                 | Status                    | Evidence                                                                                                                                                                                                                      |
| ------------------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local CI                              | PASS                      | `npm run ci:local`; 147 first-party source files, maximum 494 lines, strict types, 14 tests, production builds and unconfigured HTTP boundaries                                                                               |
| Migration 0006                        | PASS                      | Applied to fresh disposable PostgreSQL 16, adds language/catalog versions and validation metadata without seeded languages                                                                                                    |
| Language administration HTTP          | PASS                      | `npm run test:languages:db`; verified Access plus matching session and same origin; canonical codes, input bounds, immutable provider roles and references                                                                    |
| Validation persistence                | PASS                      | Built HTTP requests through actual loopback WebSocket/HTTP fixtures; stable source and translated text produce a revision-bound proof that survives restart; quota failure records the attempt and preserves the last success |
| Stale evidence and concurrent editing | PASS                      | Two built processes race edits; provider and term revisions make old proof stale; replacing a path while its translation is held rejects the late sample with 409 and leaves the new path unvalidated                         |
| Ordering, default and pagination      | PASS                      | Atomic adjacent move, stale default rejection, persisted default and deletion cleanup; 53 languages exercise 50-entry pages and reject an obsolete page version; delete/recreate cannot reuse an old entry version            |
| Activation remains closed             | PASS                      | An unvalidated language returns PATH_UNVALIDATED; a successfully validated language returns DELIVERY_UNAVAILABLE; public languages remain empty                                                                               |
| Privacy and provider deletion         | PASS                      | Language responses and audit omit credentials, audio and transcript text; a referenced provider cannot be deleted, and deletion succeeds after references are removed                                                         |
| Database and related regressions      | PASS                      | `test:db` (seven tests), `test:http:db`, `test:ws:db`, `test:management:db`, `test:providers:db`, `test:samples:db`, `test:terms:db` on disposable PostgreSQL                                                                 |
| Readiness dependency check            | PASS                      | Removing the initialized language catalog row, then hiding the output-language validation column, each returns 503; restoring each dependency returns 200                                                                     |
| Browser language workflow             | PASS                      | Chrome with local signed identity: create canonicalized code and two paths, reorder, choose default, reload in another tab; stale save is refused and explicit reload shows the accepted name                                 |
| Responsive layout and shared form     | PASS                      | Language editor and saved-path sample form fit a 320 px viewport/document width; both sample forms have distinct IDs; literal angle brackets remain text; no captured browser errors/warnings                                 |
| Complete browser WAV upload/results   | NOT RUN                   | The existing Chrome file-URL permission limitation remains unresolved; sample form and HTTP upload/persistence were checked separately, without claiming a complete browser result                                            |
| Real provider access and quality      | NOT RUN                   | All provider responses/audio in these checks are synthetic fixtures; no real provider credentials or authorized battle speech supplied                                                                                        |
| Discord/audio/full acceptance         | WAITING FOR CONFIGURATION | Dedicated bot page verified; existing token cannot be viewed again. Saved token location and guild/channel/commander IDs remain pending. Media revocation, worker integration, player subtitles and PiP remain incomplete     |

The new suite owns persisted language behavior at the built HTTP boundary; existing
provider/sample suites own wire format and upload semantics. It introduces no
production test switch or fake activation path. No deployment was made.
`design.md` and `GOAL.md` remain byte-identical. Browser evidence is stored in
ignored local task artifacts. See [output languages](output-languages.md).

## Shared streaming subtitle processing — 2026-10-18 (historical)

The administrator sample now runs recognition and translation concurrently through
the shared source/language engine. This is executable processing used by the
application, but the Discord worker and authorized player-delivery boundary are
not yet connected to it. Production languages and providers remain disabled.

| Check                                                 | Status                    | Evidence                                                                                                                                                                                                         |
| ----------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local CI                                              | PASS                      | `npm run ci:local`; 131 first-party source files, largest 494 lines, strict types, 14 tests, builds and unconfigured HTTP boundaries                                                                             |
| Shared requests and independent languages             | PASS                      | Local protocol test: two Japanese subscribers plus one Korean subscriber use one recognition connection and two translations per language for two utterances                                                     |
| Audio input during slow translation                   | PASS                      | All 50 PCM frames and stream termination reach recognition while Japanese translation is held; Korean completes independently. This verifies provider input, not browser original-audio playback                 |
| Revisions, retraction and finality                    | PASS                      | Corrected text cancels the actual older HTTP request; withdrawn text clears immediately; an unchanged final transcript reuses its existing translation without an extra request                                  |
| Path replacement and source failure                   | PASS                      | Higher path version clears queued work and rejects late results without restarting recognition; a dropped recognition connection cancels its HTTP work and a fresh source receives only its own results          |
| New subscribers and release                           | PASS                      | A subscriber joining while a prior request is held receives no earlier result; the remaining subscriber continues; the last unsubscribe leads to physical recognition socket closure after the grace period      |
| Bounded translation queue                             | PASS                      | A held request followed by 40 synthetic utterances discards obsolete queued work, marks discontinuity and retains the newest 32; delayed work never overwrites a newer revision                                  |
| Configuration normalization regression                | PASS                      | Reordered keys in equivalent path settings first caused INVALID_CONFIGURATION; canonical validation now shares the same lane                                                                                     |
| Total cancellation regression                         | PASS                      | Cancelling after recognition had finished first left translation running; the owner deadline now aborts the actual held HTTP request and rejects with TIMEOUT                                                    |
| Built sample HTTP and persistence guards              | PASS                      | `npm run test:samples:db` on disposable PostgreSQL 16; upload bounds, PCM/pauses, source revisions, terminology and opt-out, failures, pair leases, stale provider/catalog rejection and safe audit remain valid |
| Related provider and catalog regressions              | PASS                      | `test:providers:db` and `test:terms:db` pass against built servers and fresh migrated PostgreSQL                                                                                                                 |
| Browser sample upload and result rendering            | NOT RUN                   | Previously blocked by the Chrome extension's lack of file-URL access. Stable/provisional translation labels were updated; no complete browser sample-result success is claimed                                   |
| Real provider access, speech quality and live latency | NOT RUN                   | Requests in these checks use loopback protocol fixtures with synthetic speech text and translations                                                                                                              |
| Discord original audio and core production acceptance | WAITING FOR CONFIGURATION | Bot token location and guild/channel/commander IDs remain pending; media, worker integration, player subtitles, PiP and network/game acceptance remain incomplete                                                |

No new deployment was made. Provider processing bounds are implementation guards,
not measured battle latency or supported-player capacity. The shared engine's
subscriber callbacks are server-internal; these tests do not replace player
WebSocket authorization or media-revocation tests. See [streaming subtitles](streaming-subtitles.md).

## Retired provider implementation checks — historical

The previous provider-specific adapter and terminology-context test sections
were superseded by the OpenAI streaming refactor on 2026-10-19. Their historical
results do not establish the behavior or quality of the current adapters.
Current evidence is recorded separately in the OpenAI section above. Generic
term-catalog persistence, authentication and revocation checks remain applicable.

## Room administration and credential protection — 2026-10-18 (historical)

Current branch scope: persistent listeners and player sockets, plus versioned
room/Discord configuration, encrypted bot credentials and the administrator
listener list. These additions have not been deployed by this implementation
task. Discord audio, real subtitles, provider settings and PiP remain incomplete.

| Check                                                         | Status  | Evidence                                                                                                                                                                                          |
| ------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source checks and unconfigured boundaries                     | PASS    | `npm run ci:local`; 86 first-party source files, largest 386 lines; strict types, seven unit tests, web/migration/worker builds and built HTTP smoke                                              |
| Existing database, HTTP and socket contracts                  | PASS    | `npm run test:db` (seven tests), `npm run test:http:db` and `npm run test:ws:db` on disposable PostgreSQL 16                                                                                      |
| Authenticated management HTTP                                 | PASS    | `npm run test:management:db`; generated RS256 assertion plus persisted Better Auth cookie; no assertion, no cookie, forged assertion and foreign Origin rejected                                  |
| Empty-POST administrator sign-in regression                   | PASS    | The new built-Nitro test first reproduced HTTP 415; preserving the absent request body makes the unchanged bodyless POST return 200                                                               |
| Credential storage and failure handling                       | PASS    | Independent Node crypto decryption verifies AES-256-GCM storage; tag tampering, cross-room ciphertext, wrong key and missing key reject saves without advancing the version                       |
| Versioning, redaction and restart                             | PASS    | Concurrent same-version writes yield one 200 and one 409; reads/audits omit credentials; replacement gets a fresh nonce; stopped state, settings and administrator cookie survive process restart |
| Exact-generation administrator removal                        | PASS    | Signed administrator removes an actual WebSocket session; wrong generation returns 404, correct generation sends ADMINISTRATOR_REMOVED and closes the socket                                      |
| Migration 0003                                                | PASS    | Applied the additive room configuration migration and repeated `npm run db:migrate` successfully; readiness and all database-backed checks use the migrated schema                                |
| Administrator browser flow                                    | PASS    | Chrome on macOS with a local signed-identity fixture; save/reload persists settings, no credential is repopulated, stale second-tab edit is rejected, explicit reload recovers current version    |
| Browser removal and narrow layout                             | PASS    | Player receives the administrator-removal message and does not re-enter after refresh; populated admin form/list at 320px has document width 320px                                                |
| Real Access operator sign-in and Discord reception            | NOT RUN | Local keys and a test-only JWKS response do not validate live Access policy or Discord token permissions; token storage and guild/channel/commander inputs remain pending                         |
| Audio, subtitle/provider paths, PiP and production acceptance | NOT RUN | No new transport or provider is enabled; the full design.md objective remains incomplete                                                                                                          |

Browser screenshots are retained in ignored local task artifacts. Only a fake
local bot credential and local test IDs were used; the fake credential was removed
after verification. The browser fixture still goes through RSA verification and
the database-backed session; no production authentication bypass was added.
The source specification files remain byte-identical. Unconfirmed media shutdown
continues to show DISCONNECTING and never grants a replacement command access.

## Player WebSocket and browser sessions — 2026-10-18 (historical)

Scope of the preceding stage: persistent listeners plus real player sockets and the waiting-room
interface. With a migrated database, entry is available as JOINING. Original audio,
actual subtitle delivery and media revocation remain unavailable; no listener is
authorized for command delivery. The full design.md objective remains incomplete.

| Check                                                                                        | Status  | Evidence                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source limits, formatting, strict types, unit tests, builds and unconfigured HTTP boundaries | PASS    | `npm run ci:local`; 73 first-party source files, largest 318 lines; seven unit tests                                                                                              |
| Database coordinator and HTTP regressions                                                    | PASS    | `npm run test:db` (seven tests) and `npm run test:http:db` against disposable PostgreSQL 16                                                                                       |
| Real player WebSocket authorization                                                          | PASS    | `npm run test:ws:db`; foreign Origin rejected at upgrade, invalid credential receives no session/list, client subtitle publication closes the connection                          |
| Cross-process replacement and close confirmation                                             | PASS    | Same suite uses two built Node processes sharing PostgreSQL; replacement on B sends terminal state and closes A's socket; old credentials cannot register a live socket           |
| Heartbeat, recovery and graceful server shutdown                                             | PASS    | Real nonce/pong renews the database heartbeat; socket closure and graceful process shutdown leave no open registration; reconnection retains session/generation                   |
| Browser entry, refresh and public list                                                       | PASS    | Chrome on macOS; entry renders JOINING, nickname `<前排>验证-1018` is literal text, a fresh tab reads the existing list; refresh preserves the original session ID and generation |
| Browser replacement and obsolete-page refresh                                                | PASS    | Second tab takes generation 2; first tab displays the required replacement notice; refreshing it creates no third session or generation                                           |
| Browser recovery and pending leave                                                           | PASS    | Local server restart restores one socket on generation 2; a leave during outage survives refresh, ends generation 2 and opens no replacement socket                               |
| Narrow layout                                                                                | PASS    | Chrome viewport and document width both 320px; entry/listener controls and list remain readable; screenshots retained in local task artifacts                                     |
| Migration 0002                                                                               | PASS    | `npm run db:migrate` applied `player_connection` on PostgreSQL 16; schema used by the real socket and browser checks                                                              |
| Hard-crash registration recovery                                                             | NOT RUN | Unconfirmed sockets remain fail-closed; an operational method to prove owning transport shutdown and reconcile orphaned rows is still required                                    |
| Live Discord, original audio, actual subtitles, providers and PiP                            | NOT RUN | No live audio/provider credentials have been used and no media adapter is enabled; these results cannot establish sound shutdown or translation quality                           |
| Production/network/game-mode acceptance                                                      | NOT RUN | These implementation checks used loopback HTTP/WebSocket on macOS, not a player network or AION2                                                                                  |

The browser checks are functional checks, not a complete accessibility audit.
The list intentionally retains DISCONNECTING rows while media shutdown is
unconfirmed. No test fixture or enabled language is seeded into production.
The waiting-room WebSocket sends no battle commands or subtitle history.

The branch incorporates remote main's migration packaging at `09bbb8b`. A clean
`npm ci` followed by all four validation commands above passed after integration.
Gitleaks 8.30.1 scanned the full available Git history with redaction and reported
no leaks. The source specification files remain byte-identical.

## Persistent HTTP stage — 2026-10-18 (historical)

Scope of the preceding implementation stage: persistent listener lifecycle,
guarded HTTP operations and local PostgreSQL. At that stage browser entry was
disabled. The current waiting-room status and later checks are recorded above.

| Check                                                                                                  | Status  | Evidence                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source limits, formatting, strict types, unit tests, web/worker build and unconfigured HTTP boundaries | PASS    | `npm run ci:local`; 58 first-party source files, largest 260 lines; seven unit tests                                                                                                                    |
| Database-backed administrator and listener operations                                                  | PASS    | `npm run test:db`; seven tests total, including six listener scenarios using actual PostgreSQL 16                                                                                                       |
| Atomic cross-room replacement and concurrent entry                                                     | PASS    | Eight concurrent entries produce generations 1–8 with only generation 8 ACTIVE; NFC variants share the global nickname key                                                                              |
| Idempotency, obsolete retries, stale cleanup, and uncertain removal                                    | PASS    | Concurrent copies of one request return one session; old retries never replace the current one; A→B→C waits for A as well as B; partial acknowledgements keep JOINING/DISCONNECTING                     |
| Language subscription persistence and refusal                                                          | PASS    | Enabled local fixture selection preserves session/generation, increments subscription version; disabled code is refused; no transport revocation called                                                 |
| Built HTTP API with a real database                                                                    | PASS    | `npm run test:http:db`; origin and credential rejection, 202 JOINING, terminal replacement, replay conflict, public field allowlist, unauthorized management denial, process restart and explicit leave |
| Migration and populated-schema upgrade                                                                 | PASS    | `npm run db:migrate` repeated successfully; migration 0001 applied to an isolated 0000 schema containing one legacy session, preserving the row and initialized subscription version                    |
| Specifications kept identical                                                                          | PASS    | `cmp design.md GOAL.md`                                                                                                                                                                                 |
| Discord application lookup                                                                             | PASS    | User-supplied Developer Portal application `1561310594714304685` is named `babel-aion2`; bot page inspected in the authenticated browser                                                                |
| Live Discord reception and actual media/subtitle shutdown                                              | NOT RUN | The bot token cannot be viewed again in the portal; token storage location and guild/channel/commander IDs are pending. No transport adapter selected or enabled                                        |
| Browser refresh, replacement message, sound shutdown, and WebSocket delivery                           | NOT RUN | Server restore/terminal data is implemented; listening UI and WebSocket are not connected                                                                                                               |
| Provider configuration, subtitles, PiP, production deployment and actual network/game-mode acceptance  | NOT RUN | Remain required by the full design; no production changes in this implementation batch                                                                                                                  |

Transport acknowledgement fixtures are simulated. They prove coordinator ordering
and database state, not actual audio stop, old-token rejection or subtitle delivery.
The public lobby still advertises zero languages/providers and unavailable entry.
There is no claim that live Cloudflare policy or production media has passed.

At the end of that stage, the implementation was retained in the dedicated
Codex-managed `babel-implementation` worktree. The newly configured GitHub remote
had no integration branch yet. Remote main was created during the later WebSocket
stage; worktree cleanup still requires verified remote integration of task commits.

## Scaffold baseline

Date: 2026-10-18. Scope: scaffold validation and initial private release,
not full product delivery. Release source: `09bbb8bf88600df29edea0f0e63792aaa746129e`.

| Check                                                                 | Status  | Evidence                                                                                                                                               |
| --------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Original brief copied verbatim to both specification files            | PASS    | `cmp` confirmed design.md, GOAL.md, and the supplied attachment are identical                                                                          |
| Source line limits                                                    | PASS    | 41 first-party source files; largest is main.css at 228 lines; maximum 800                                                                             |
| Formatting and strict types                                           | PASS    | `npm run ci:local` completed; all workspace type checks and formatting passed                                                                          |
| Nickname validation and language selection                            | PASS    | Four tests cover NFC, case, control characters, code-point limit, preference order, and Chinese writing systems                                        |
| Signed Access identity, forged signature, issuer/audience/time checks | PASS    | Generated RS256 test keys; real signature checks with stubbed JWKS transport                                                                           |
| Same-origin checks and protected route classification                 | PASS    | Remaining auth tests in the seven-test unit suite passed                                                                                               |
| PostgreSQL migrations and repeated application                        | PASS    | Two successful migration runs against disposable local PostgreSQL 16; a later generation check found no schema drift                                   |
| Persistent Better Auth session across auth instances                  | PASS    | One database-backed test signed in, saved an HTTP-only cookie, restored its session through a new auth instance, and rejected a fabricated assertion   |
| Production web and worker builds                                      | PASS    | `npm run build` completed under Node 24.18.0; Nuxt 4.6.2 / Vue 3.5.44 / TypeScript 6.0.3                                                               |
| Built HTTP public/admin boundaries and unavailable entry              | PASS    | `npm run test:http`: public lobby 200, protected routes 401, forged identities 403, unavailable entry and database readiness 503                       |
| Browser rendering and narrow viewport                                 | PASS    | Codex in-app browser on macOS; dark lobby, editable nickname, disabled entry; 320px viewport and document width both 320px                             |
| Administrator navigation with missing configuration                   | PASS    | Full page navigation from the lobby reached /admin and displayed the protected 503 state                                                               |
| Container image build and non-root runtime                            | PASS    | Docker build succeeded; container UID 1000; lobby/live probe 200 and unconfigured admin/readiness 503                                                  |
| Private source and secret boundaries                                  | PASS    | Private GitHub repository created; complete application history scanned without detected credentials; production settings are in private infra         |
| Private release pipeline and image publication                        | PASS    | Self-hosted workflow passed local-equivalent checks, real database tests, bundled migration, and container probes before publishing a unique image tag |
| Read-only container and database readiness                            | PASS    | Local non-root container with read-only root filesystem, dropped capabilities, and a real migrated PostgreSQL database returned readiness 200          |
| Actual Cloudflare policy, proxy, and origin arrangement               | PASS    | HTTPS lobby, ten frontend assets and readiness 200; protected pages/APIs redirect to Access; origin rejects absent and forged identities               |
| Production migration and web rollout                                  | PASS    | ArgoCD migration hook Succeeded; application Synced / Healthy; two ready replicas match the published registry digest                                  |
| Production browser and signing key access                             | PASS    | In-app browser rendered the dark lobby and reached the real Access sign-in form; application retrieved signing keys with HTTP 200                      |
| Authenticated administrator browser session                           | NOT RUN | Requires a real authorized human Access sign-in; database session behavior is covered separately                                                       |
| Discord DAVE audio, media delivery, revocation and concurrency        | NOT RUN | Transport and entry lifecycle not implemented                                                                                                          |
| Provider management, credentials, languages and live quality          | NOT RUN | Adapters and settings UI not implemented; enabled language list is empty                                                                               |
| Background audio, Document PiP and AION2 display mode                 | NOT RUN | Requires implemented transport and a real player device                                                                                                |
| Production backup/restore rehearsal and rollback                      | NOT RUN | Initial scaffold release; no production restore rehearsal or previous Babel release to restore                                                         |

The automated result is seven unit tests, one real-database integration test,
and a separate built-server HTTP smoke suite, with no skipped tests. Tests use
generated keys and local-only language fixtures. A local JWT test does not
establish Cloudflare's live policy. A database-backed auth test does not establish
listener revocation. Browser checks are not a complete accessibility audit;
200% zoom and the authenticated management UI were not tested in a live Access session.

## Dependency audit

`npm audit` reports **18 dependency-graph advisories: 14 high, 4 moderate**.
The remaining root packages are:

- `braces` 3.0.3: nested-pattern stack exhaustion, reached through glob/watch tooling.
- `node-forge` 1.4.0: RSA verification advisory, reached through development TLS tooling.
- An older transitive `esbuild` used by Drizzle's loader: development-server origin checks.

These remain unresolved in the package graph. The scanned final
`.output/server/node_modules` tree contains none of those three packages; the
build/development dependency graph still carries the advisories. The directly
pinned Vue version was updated to 3.5.44. No forced downgrade of Nuxt or Drizzle
was applied. This is not a claim that the entire dependency graph is vulnerability-free.

## External inputs for later live checks

- A second speaking member for live source-separation and simultaneous-speaking
  checks, followed by member leave/re-entry. Single-member audible playback is
  human-confirmed. The existing all-channel mode
  does not require a commander-ID list; the production bot credential is saved
  and the source is connected. Graceful worker replacement passed; abrupt-loss
  fencing evidence is still pending.
- Selected provider credentials and authorized battle-command samples for
  language-specific quality checks after configuration.
- An unlocked supported browser/device, the actual AION2 display mode, and player
  network access for native-window, background, end-to-end and capacity checks.

Werift has already been selected and local revocation/relay checks passed. These
inputs concern the remaining production and live acceptance work; the shipped
web application can keep its language list empty until paths are validated.

## Discord source flapping (2026-10-19)

Production `voice_source_run` rows showed two community rooms each retiring their
Discord source about 3.2 seconds after every claim and reclaiming 5 seconds later
(one room advanced from generation 11 to 25 in four minutes); players saw the bot
repeatedly join and leave. The worker previously treated any member Opus decode
error, member receive-stream error or informational voice-connection error as a
fatal source failure, and logged nothing. After logging was added, every failure
was an `AggregateError` of TCP timeouts to Discord's Cloudflare voice gateway on
port 2083. The voice worker NetworkPolicy in private infra only allowed public
TCP 443; it now also allows the Cloudflare HTTPS-alternate ports (2053, 2083,
2087, 2096, 8443).

| Check                                                   | Result | Evidence                                                                                                                                                 |
| ------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Member packet errors are non-fatal; failures are logged | PASS   | `npm run ci:local` passed                                                                                                                                |
| Voice pod reaches Discord voice gateway TCP 2083        | PASS   | Socket probe from the worker pod: timeout before the policy change, open after                                                                           |
| Production stops flapping                               | PASS   | After the policy applied at 11:21 UTC, room `b99f0b7a…` generation 284 stayed open with no further `source-failed` logs; earlier runs closed after 3–5 s |

## Listener capacity (2026-10-20)

Target: five rooms with 1,000 listeners in total. See [listener capacity](capacity.md).

| Check                                                    | Result                    | Evidence                                                                                                                                                                                         |
| -------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1,000 listeners, 5 rooms, 60 ms packets, direct ICE      | PASS                      | `npm run test:capacity:db` in Linux arm64 Docker, worker pinned to 2 CPUs and web replicas to 1 CPU: all audio connected, 0 socket closes, 0 peer failures, 16.7 packets/s each, worker 0.58 CPU |
| 1,000 listeners, 5 rooms, 60 ms packets, relay-only TURN | PASS                      | Same, worker over TURN/TCP and players over TURN/UDP through coturn 4.18 with 2,000 relay allocations: worker 0.65 CPU, coturn about 0.6 CPU                                                     |
| 1,000 listeners, 5 rooms, 20 ms packets                  | PASS                      | Same as the first row: 49.3 packets/s each, worker 1.52 CPU                                                                                                                                      |
| Chromium decodes shard-published audio                   | PASS                      | Built-in browser listener in a local player room: 16.7 packets/s, 0 lost, 0 concealed samples, rising decoded audio energy                                                                       |
| Five sources on a two-connection worker pool             | PASS                      | `player-rooms.test.ts`: all five claims succeed, one session holds every lock, terminating it invalidates all five. The previous ownership code times out on the third claim                     |
| Mixer keeps real time under late timer callbacks         | PASS                      | `room-audio.test.ts` with 21 ms callbacks: at least 49 frames per second and no discarded speech. The previous mixer fails this test                                                             |
| 60 ms packets carry contiguous mixed frames              | PASS                      | `room-audio.test.ts`: three packets of 2,880 samples, first tone then directly the second                                                                                                        |
| Map revision push across replicas                        | PASS                      | `npm run test:community:db`: a socket on replica A receives a new revision after a stroke through replica B and again after erasure                                                              |
| Existing suites                                          | PASS                      | `npm run test:db`, `test:media:db`, `test:subtitles:db`, `test:ws:db`, `test:http:db`, `test:network:db`, `test:community:db`                                                                    |
| DigitalOcean AMD64 capacity                              | NOT RUN                   | Requires production resources; see the requirements in [listener capacity](capacity.md)                                                                                                          |
| Production TURN relay ports for 1,000 listeners          | WAITING FOR CONFIGURATION | The shared coturn exposes 40 relay ports per listener protocol; relay-only delivery needs two allocations per listener                                                                           |

## Git and task cleanup

The implementation, release evidence, published-image rollback rehearsal
and status reconciliation are merged in the application repository. The private
release workflow published the verified web and voice images. At the user's
request, infra changes were made in its primary checkout and pushed directly;
ArgoCD then deployed both runtimes and the relay policies.

The Codex-managed `babel-implementation` worktree is retained for unfinished
live-audio work. Its local credential, preview configuration and test evidence
are ignored by Git; the earlier preview process is no longer serving its port.
Rehearsal containers, databases, temporary registry credentials and downloaded
images were removed. Final preview/worktree cleanup follows completion of the
remaining live work and remote integration verification; other tasks are preserved.

The latest local directory check found no missing paths or lookup errors.
The accessible app task list reported no
unavailable host or source. Remote-host path existence was not independently
verified by a remote filesystem probe.
