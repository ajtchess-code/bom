// Records one window with the Mac's own capture and video hardware, and makes clips from the pieces.
// Used by the app through a few plain commands, so that everything else can be shared with Windows and Linux.
import AVFoundation
import AppKit
import ScreenCaptureKit
import UniformTypeIdentifiers
import VideoToolbox

func fail(_ text: String) -> Never { FileHandle.standardError.write((text + "\n").data(using: .utf8)!); exit(1) }
let args = CommandLine.arguments
func argument(_ i: Int) -> String { i < args.count ? args[i] : "" }
func number(_ i: Int) -> Double { Double(argument(i)) ?? 0 }

func find(_ title: String, _ extra: String) {
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    let programs = ["worldofseabattleclient.exe", "worldofseabattle.exe", "world of sea battle.exe", "wosb.exe", title]
    var best: (id: Int, w: Int, h: Int)?
    for w in list where (w[kCGWindowLayer as String] as? Int) == 0 {
        // Window titles need the screen recording permission. Program names do not.
        let name = (w[kCGWindowName as String] as? String ?? "").lowercased(), owner = (w[kCGWindowOwnerName as String] as? String ?? "").lowercased()
        let other = extra.lowercased()
        guard programs.contains(owner) || (name == title && owner != "finder") || (!other.isEmpty && (owner == other || name == other)),
              let id = w[kCGWindowNumber as String] as? Int, let b = w[kCGWindowBounds as String] as? [String: Double],
              let width = b["Width"], let height = b["Height"], width >= 320, height >= 240 else { continue }
        let scale = NSScreen.main?.backingScaleFactor ?? 1
        let found = (id, Int(width * scale), Int(height * scale))
        if best == nil || best!.w * best!.h < found.1 * found.2 { best = found }
    }
    if let b = best { print(b.id, b.w, b.h) } else { exit(1) }
}

final class Recorder: NSObject, SCStreamOutput, SCStreamDelegate, AVAssetWriterDelegate {
    let writer = AVAssetWriter(contentType: UTType.mpeg4Movie)
    let video: AVAssetWriterInput, sound: AVAssetWriterInput
    let prefix: URL, queue = DispatchQueue(label: "capture")
    var stream: SCStream?, started = false, count = 0, clock = 0.0, list: FileHandle

    init(width: Int, height: Int, bitrate: Int, seconds: Double, prefix: URL) throws {
        self.prefix = prefix
        video = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width, AVVideoHeightKey: height,
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: bitrate, AVVideoExpectedSourceFrameRateKey: 60, AVVideoAllowFrameReorderingKey: false,
                AVVideoMaxKeyFrameIntervalDurationKey: 2, AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel],
        ])
        sound = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 160_000])
        let csv = prefix.appendingPathExtension("csv")
        FileManager.default.createFile(atPath: csv.path, contents: nil)
        list = try FileHandle(forWritingTo: csv)
        super.init()
        for input in [video, sound] { input.expectsMediaDataInRealTime = true; writer.add(input) }
        writer.outputFileTypeProfile = .mpeg4AppleHLS
        writer.preferredOutputSegmentInterval = CMTime(seconds: seconds, preferredTimescale: 600)
        writer.delegate = self
    }
    func begin(at time: CMTime) {
        started = true
        writer.initialSegmentStartTime = time
        guard writer.startWriting() else { fail("writer: \(writer.error?.localizedDescription ?? "")") }
        writer.startSession(atSourceTime: time)
    }
    func assetWriter(_ writer: AVAssetWriter, didOutputSegmentData data: Data, segmentType: AVAssetSegmentType, segmentReport: AVAssetSegmentReport?) {
        if segmentType == .initialization { try? data.write(to: URL(fileURLWithPath: prefix.path + ".init")); return }
        let name = prefix.lastPathComponent + String(format: "-%06d.m4s", count)
        count += 1
        let length = segmentReport?.trackReports.map { $0.duration.seconds }.max() ?? writer.preferredOutputSegmentInterval.seconds
        do { try data.write(to: prefix.deletingLastPathComponent().appendingPathComponent(name)) } catch { fail("disk: \(error.localizedDescription)") }
        list.write("\(name),\(clock),\(clock + length)\n".data(using: .utf8)!)
        clock += length
    }
    func stream(_ stream: SCStream, didOutputSampleBuffer buffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard buffer.isValid else { return }
        if type == .screen {
            let info = (CMSampleBufferGetSampleAttachmentsArray(buffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]])?.first
            guard let raw = info?[.status] as? Int, SCFrameStatus(rawValue: raw) == .complete else { return }
            if !started { begin(at: buffer.presentationTimeStamp) }
            if video.isReadyForMoreMediaData { video.append(buffer) }
        } else if started, sound.isReadyForMoreMediaData { sound.append(buffer) }
        if started, writer.status == .failed { fail("writer: \(writer.error?.localizedDescription ?? "")") }
    }
    func stream(_ stream: SCStream, didStopWithError error: Error) { finish() }
    func finish() {
        guard started, writer.status == .writing else { exit(0) }
        video.markAsFinished(); sound.markAsFinished()
        writer.finishWriting { exit(0) }
    }
}
func record() async throws {
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
    guard let window = content.windows.first(where: { Int($0.windowID) == Int(number(2)) }) else { fail("The game window has closed.") }
    let recorder = try Recorder(width: Int(number(3)), height: Int(number(4)), bitrate: Int(number(5)), seconds: number(6), prefix: URL(fileURLWithPath: argument(7)))
    let settings = SCStreamConfiguration()
    settings.width = Int(number(3)); settings.height = Int(number(4))
    settings.minimumFrameInterval = CMTime(value: 1, timescale: 60)
    settings.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
    settings.queueDepth = 8; settings.scalesToFit = true
    settings.capturesAudio = true; settings.sampleRate = 48000; settings.channelCount = 2
    // One window's picture, with the sound of the game and voice chat: the sound of a window filter is that app's own.
    let stream = SCStream(filter: SCContentFilter(desktopIndependentWindow: window), configuration: settings, delegate: recorder)
    try stream.addStreamOutput(recorder, type: .screen, sampleHandlerQueue: recorder.queue)
    // Sound of the whole Mac comes from a second stream without a picture of its own.
    let all = SCStreamConfiguration()
    all.width = 2; all.height = 2; all.minimumFrameInterval = CMTime(value: 1, timescale: 1)
    all.capturesAudio = true; all.sampleRate = 48000; all.channelCount = 2; all.excludesCurrentProcessAudio = true
    var desktop: SCStream?
    if let display = content.displays.first {
        desktop = SCStream(filter: SCContentFilter(display: display, excludingWindows: []), configuration: all, delegate: nil)
        try desktop?.addStreamOutput(recorder, type: .audio, sampleHandlerQueue: recorder.queue)
    } else { try stream.addStreamOutput(recorder, type: .audio, sampleHandlerQueue: recorder.queue) }
    recorder.stream = stream
    try await stream.startCapture()
    try await desktop?.startCapture()
    // The app closes this pipe when it wants the recording to end, and it also closes if the app crashes.
    let end = { recorder.queue.async { recorder.finish() } }
    signal(SIGINT, SIG_IGN)
    let source = DispatchSource.makeSignalSource(signal: SIGINT, queue: .global()); source.setEventHandler(handler: end); source.resume()
    Thread.detachNewThread { while !FileHandle.standardInput.availableData.isEmpty {}; end() }
    while true { try await Task.sleep(nanoseconds: 1_000_000_000); _ = (source, desktop) }
}

/// Pieces of one session are one fragmented file cut up, so putting them back together is copying bytes.
func join(_ out: URL, _ pieces: [URL]) async throws {
    var groups: [(name: String, files: [URL])] = []
    for p in pieces {
        let name = String(p.deletingPathExtension().lastPathComponent.split(separator: "-").first ?? "")
        if groups.last?.name == name { groups[groups.count - 1].files.append(p) } else { groups.append((name, [p])) }
    }
    let movie = AVMutableComposition()
    let picture = movie.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
    var sound: AVMutableCompositionTrack?, at = CMTime.zero, temporary: [URL] = []
    defer { temporary.forEach { try? FileManager.default.removeItem(at: $0) } }
    for g in groups {
        let folder = g.files[0].deletingLastPathComponent(), whole = out.appendingPathExtension("\(temporary.count).mp4")
        temporary.append(whole)
        try Data(contentsOf: folder.appendingPathComponent(g.name + ".init")).write(to: whole)
        let handle = try FileHandle(forWritingTo: whole)
        for f in g.files { try handle.seekToEnd(); try handle.write(contentsOf: Data(contentsOf: f, options: .alwaysMapped)) }
        try handle.close()
        let asset = AVURLAsset(url: whole, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        guard let v = try await asset.loadTracks(withMediaType: .video).first else { fail("A part of the recording has no picture.") }
        // Later pieces keep their place in time, so skip the empty stretch before the first one.
        let segments = try await v.load(.segments).filter { !$0.isEmpty }
        guard let first = segments.first, let last = segments.last else { continue }
        let range = CMTimeRange(start: first.timeMapping.target.start, end: last.timeMapping.target.end)
        try picture.insertTimeRange(range, of: v, at: at)
        if let a = try await asset.loadTracks(withMediaType: .audio).first {
            if sound == nil { sound = movie.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) }
            let heard = CMTimeRangeGetIntersection(range, otherRange: try await a.load(.timeRange))
            if heard.duration > .zero { try sound?.insertTimeRange(heard, of: a, at: at + (heard.start - range.start)) }
        }
        at = at + range.duration
    }
    try await write(movie, AVAssetExportPresetPassthrough, CMTimeRange(start: .zero, duration: at), out)
}
func write(_ asset: AVAsset, _ preset: String, _ range: CMTimeRange, _ out: URL, limit: Int64 = 0) async throws {
    guard let session = AVAssetExportSession(asset: asset, presetName: preset) else { fail("The clip could not be written.") }
    try? FileManager.default.removeItem(at: out)
    session.outputURL = out; session.outputFileType = .mp4; session.timeRange = range; session.shouldOptimizeForNetworkUse = true
    if limit > 0 { session.fileLengthLimit = limit }
    await session.export()
    if session.status != .completed { fail(session.error?.localizedDescription ?? "The clip could not be written.") }
}
func picture(_ clip: URL, _ out: URL, _ at: Double) async throws {
    let maker = AVAssetImageGenerator(asset: AVURLAsset(url: clip))
    maker.maximumSize = CGSize(width: 1280, height: 1280); maker.appliesPreferredTrackTransform = true
    let image = try await maker.image(at: CMTime(seconds: at, preferredTimescale: 600)).image
    guard let data = NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [.compressionFactor: 0.8]) else { fail("no picture") }
    try data.write(to: out)
}

@main struct Tool {
    static func main() async {
        do {
            switch argument(1) {
            case "find": find(argument(2), argument(3))
            case "record": try await record()
            case "join": try await join(URL(fileURLWithPath: argument(2)), args.dropFirst(3).map { URL(fileURLWithPath: $0) })
            case "preview":
                let range = CMTimeRange(start: CMTime(seconds: number(4), preferredTimescale: 600), duration: CMTime(seconds: number(5), preferredTimescale: 600))
                let limit = Int64((number(6) + 128_000) / 8 * number(5))
                try await write(AVURLAsset(url: URL(fileURLWithPath: argument(2))), AVAssetExportPreset1280x720, range, URL(fileURLWithPath: argument(3)), limit: limit)
            case "picture": try await picture(URL(fileURLWithPath: argument(2)), URL(fileURLWithPath: argument(3)), number(4))
            default: fail("find | record | join | preview | picture")
            }
        } catch { fail(error.localizedDescription) }
    }
}
