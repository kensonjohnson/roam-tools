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
        try send(["ready": true])
        while let header = try readExactly(4, allowEOF: true) {
            let count = header.withUnsafeBytes { Int(UInt32(littleEndian: $0.loadUnaligned(as: UInt32.self))) }
            if count == 0 {
                try send(["text": try await manager.finish()])
                return
            }
            guard count <= 5_120, count.isMultiple(of: 2),
                  let pcm = try readExactly(count) else { throw FrameError.invalidLength }
            let frames = count / 2
            let audio = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames))!
            let samples = audio.floatChannelData![0]
            audio.frameLength = audio.frameCapacity
            pcm.withUnsafeBytes { bytes in
                for i in 0..<frames {
                    let value = bytes.loadUnaligned(fromByteOffset: i * 2, as: Int16.self)
                    samples[i] = Float(Int16(littleEndian: value)) / 32_768
                }
            }
            try await manager.appendAudio(audio)
            try await manager.processBufferedAudio()
            try send(["text": await manager.getPartialTranscript()])
        }
    }
}
