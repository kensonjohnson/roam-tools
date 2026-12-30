import CoreML
import FluidAudio
import Foundation

/// Classifies full Silero blocks without adding VAD buffering to live ASR. Once the first quiet
/// block has gone to ASR, hold the pause in memory so a confirmed endpoint needn't feed it all.
struct Endpoint {
    private static let config = VadSegmentationConfig(minSilenceDuration: 2)
    private static let maxHeld = VadManager.sampleRate * 4

    private let vad: VadManager
    private var state = VadStreamState.initial()
    private var block: [Float] = []
    private var held: [Float] = []
    private var trimThrough = 0
    private(set) var available = true
    private(set) var endpoint = false

    init?(_ path: String) {
        guard path.hasPrefix("/"), path.hasSuffix(".mlmodelc") else { return nil }
        let config = MLModelConfiguration()
        config.computeUnits = .cpuAndNeuralEngine
        guard let model = try? MLModel(
            contentsOf: URL(fileURLWithPath: path, isDirectory: true), configuration: config
        ) else { return nil }
        vad = VadManager(config: VadConfig(defaultThreshold: 0.85), vadModel: model)
    }

    mutating func push(_ samples: [Float]) async -> [Float] {
        guard available else { return samples }
        var forwarded: [Float] = []
        var offset = 0
        while offset < samples.count {
            let next = min(offset + VadManager.chunkSize - block.count, samples.count)
            let part = samples[offset..<next]
            if state.tempEndSample != nil || endpoint {
                held.append(contentsOf: part)
            } else {
                forwarded.append(contentsOf: part)
            }
            block.append(contentsOf: part)
            offset = next

            if held.count > Self.maxHeld {
                // If the browser hasn't acted on an endpoint, keep all samples and revert to manual.
                break
            }
            guard block.count == VadManager.chunkSize else { continue }
            guard let result = try? await vad.processStreamingChunk(block, state: state, config: Self.config),
                  result.probability.isFinite else { break }
            block.removeAll(keepingCapacity: true)
            state = result.state
            if result.event?.isEnd == true {
                endpoint = true
                trimThrough = held.count
            } else if state.triggered && state.tempEndSample == nil {
                // Includes a fresh speech start after an endpoint.
                endpoint = false
                forwarded.append(contentsOf: held)
                held.removeAll(keepingCapacity: true)
            }
        }
        if held.count > Self.maxHeld || block.count == VadManager.chunkSize {
            available = false
            endpoint = false
            block.removeAll()
            forwarded.append(contentsOf: held)
            held.removeAll()
            forwarded.append(contentsOf: samples[offset...])
        }
        return forwarded
    }

    func finish() -> [Float] {
        // Keep all audio received after the endpoint, including a short final packet.
        endpoint ? Array(held[trimThrough...]) : held
    }
}