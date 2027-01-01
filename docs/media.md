# Pictures, video and sound

With a media service set up, agents can make pictures, videos, voices, music and sound effects. Without one, they write
scripts and prompts for such tools instead.

> **Not tried on a real service yet.** This part is tested against stand-in servers only. Start with something short and
> cheap, and compare what the service charges with what Dezent told you.

## Turn it on

Set one or both in `.env`, and restart Dezent (`docker compose up -d`):

| Service | Makes | Lines in `.env` |
|---|---|---|
| [fal.ai](https://fal.ai) | pictures, video, voices, music, sounds | `DEZENT_FAL_KEY` |
| A speech server with an OpenAI-compatible address, such as llm-secure-gateway | voices | `DEZENT_SPEECH_URL`, and `DEZENT_SPEECH_KEY` if it wants one |

With both, voices come from your speech server and the rest from fal.ai. The assistant then has the tool `make_media`.
Give it to another agent in its form, under tools. Ready-made agents for creative work take it when you add them.

## It asks each time

Before anything is made, the agent shows the service, the model, the text or prompt, and what it is expected to cost
where the service says so. Nothing is sent before you say yes, and nothing is made in a run where nobody can answer.

The file is then kept in the chat, with a player for sound and video. Files over 25 MB load when you press a button.

## Other models

Each line is optional; left empty, the usual model is taken.

| Line | Usual |
|---|---|
| `DEZENT_PICTURE_MODEL` | `google/nano-banana-3` |
| `DEZENT_PICTURE_EDIT_MODEL` | `google/nano-banana-3/edit` |
| `DEZENT_VIDEO_MODEL` | `kling/v4/text-to-video` |
| `DEZENT_VIDEO_IMAGE_MODEL` | `kling/v4/image-to-video` |
| `DEZENT_VOICE_MODEL` | `elevenlabs/tts/eleven-v4` |
| `DEZENT_MUSIC_MODEL` | `elevenlabs/music/v2.5` |
| `DEZENT_SOUND_MODEL` | `elevenlabs/sound-effects/v3` |
| `DEZENT_SPEECH_MODEL` | `tts-1` |
| `DEZENT_SPEECH_VOICE` | `alloy` |
