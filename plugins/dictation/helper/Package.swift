// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "DictationRecognizer",
    platforms: [.macOS(.v15)],
    dependencies: [
        .package(
            url: "https://github.com/FluidInference/FluidAudio.git",
            revision: "07346bf506b60968f88054d58d21e2e0fd66417a",
            traits: []
        ),
    ],
    targets: [
        .executableTarget(
            name: "recognizer",
            dependencies: [.product(name: "FluidAudio", package: "FluidAudio")]
        ),
    ]
)
