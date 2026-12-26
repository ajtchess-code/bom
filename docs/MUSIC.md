# Music quality

The bot only sends commands. An outside Lavalink server fetches the songs and sends the sound to Discord, so that server decides how the music sounds.

## Find out what is wrong

While it stutters, open **Admin** on the dashboard and read the line under "Listening capacity".

| It says | Meaning | What helps |
|---|---|---|
| Audio is stuttering, with a high CPU | The audio server is overloaded | A bigger or private plan, or a second server |
| Audio is stuttering, with a normal CPU | The audio server cannot fetch songs fast enough | A larger buffer (below), or a second server |
| Audio is smooth, but you hear stutter | The sound is lost between the audio server and Discord | An audio server near your Discord voice region |

## The first song after a bot joins

A new voice connection needs a moment before it is steady. The bot joins, loads the song on pause, and starts the sound when the connection has been up for 5 seconds. Meanwhile the audio server fills its buffer, so the song does not start with nothing in reserve. If the connection is still not up after 10 seconds, the song starts anyway. Later songs are not delayed.

`MUSIC_START_HOLD_MS` changes the 5 seconds (0 to 10000). Set it higher if the first seconds still stutter.

## Add a second server

Set `LAVALINK_SECONDARY_URLS`, for example `other.host:2333|itspassword`. When 3% or more of the sound is missing in a minute, or the connection is lost for six seconds, the bot moves the song to the other server and avoids the bad one for ten minutes. Without a second server it can only wait. It never moves a player that live captions are listening through.

## Settings on the audio server

These go in `application.yml`, if your plan lets you edit it. Otherwise ask the host's support.

```yaml
lavalink:
  server:
    bufferDurationMs: 400
    frameBufferDurationMs: 10000  # twice the default, to bridge slow moments
    opusEncodingQuality: 10
    resamplingQuality: MEDIUM     # only used when a song has to be converted
plugins:
  youtube:
    # MUSIC is for searching. The others deliver Opus, which reaches Discord unchanged.
    clients: [MUSIC, ANDROID_VR, WEB, WEBEMBEDDED]
```

Leave `IOS` out: it has no Opus, so every song is converted, which costs quality and processor time. A volume below 100 and any sound filter also convert the song.
