import AVFoundation
import Darwin
import FluidAudio
import Foundation

private enum FrameError: Error {
    case truncated, invalidLength
}

/// EOF at a frame boundary is cancellation. EOF halfway through a frame is invalid input.
private func readExactly(_ count: Int, allowEOF: Bool = false) throws -> Data? {
    var data = Data()
    while data.count < count {
        guard let part = try FileHandle.standardInput.read(upToCount: count - data.count),
              !part.isEmpty else {
            if allowEOF && data.isEmpty { return nil }
            throw FrameError.truncated
        }
        data.append(part)
    }
    return data
}

private func send<T: Encodable>(_ message: T) throws {
    var line = try JSONEncoder().encode(message)
    line.append(0x0a)
    try FileHandle.standardOutput.write(contentsOf: line)
}

private struct Partial: Encodable {
    let text: String
    let endpoint: Bool?
    let vad: Bool?
}

@main
struct Recognizer {
    static func main() async {
        guard CommandLine.arguments.count == 2 else { exit(2) }
        // Release builds must also keep transcript-bearing debug lines out of unified logging.
        AppLogger.minimumLevel = .fault
        AppLogger.mirrorsToConsole = false
        do {
            try await recognize(model: URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true))
        } catch is FrameError {
            exit(2)
        } catch {
            // Inference and I/O errors may contain private details; the parent gets only a failure status.
            exit(1)
        }
    }

    private static func recognize(model: URL) async throws {
        let manager = StreamingUnifiedAsrManager(config: UnifiedConfig(
            chunkFrames: 2, rightFrames: 5, family: .nemotronMultilingual(.en)
        ))
        try await manager.loadModels(from: model)
        try await manager.reset()
        let format = AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1)!
        let vadPath = ProcessInfo.processInfo.environment["ROAM_DICTATION_VAD"]
        var detector = vadPath.flatMap(Endpoint.init)
        var ready = ["ready": true]
        if vadPath != nil { ready["vad"] = detector != nil }
        try send(ready)
        while let header = try readExactly(4, allowEOF: true) {
            let count = header.withUnsafeBytes { Int(UInt32(littleEndian: $0.loadUnaligned(as: UInt32.self))) }
            if count == 0 {
                if let samples = detector?.finish() {
                    try await append(samples, to: manager, format: format)
                }
                try send(["text": try await manager.finish()])
                return
            }
            guard count <= 5_120, count.isMultiple(of: 2),
                  let pcm = try readExactly(count) else { throw FrameError.invalidLength }
            let samples = pcm.withUnsafeBytes { bytes in
                (0..<count / 2).map { i in
                    let value = bytes.loadUnaligned(fromByteOffset: i * 2, as: Int16.self)
                    return Float(Int16(littleEndian: value)) / 32_768
                }
            }
            let forwarded = await detector?.push(samples) ?? samples
            if !forwarded.isEmpty {
                try await append(forwarded, to: manager, format: format)
                try await manager.processBufferedAudio()
            }
            try send(Partial(
                text: await manager.getPartialTranscript(),
                endpoint: vadPath.map { _ in detector?.endpoint ?? false },
                vad: vadPath.map { _ in detector?.available ?? false }
            ))
        }
    }

    private static func append(
        _ samples: [Float], to manager: StreamingUnifiedAsrManager, format: AVAudioFormat
    ) async throws {
        guard !samples.isEmpty else { return }
        let audio = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count))!
        audio.frameLength = audio.frameCapacity
        samples.withUnsafeBufferPointer { buffer in
            audio.floatChannelData![0].update(from: buffer.baseAddress!, count: buffer.count)
        }
        try await manager.appendAudio(audio)
    }
}
