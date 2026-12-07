// Read the wording painted on a still image with the macOS Vision framework.
// Usage: swift ocr-card.swift <image>  → JSON {width, height, observations:[{text, confidence, heightRatio}]}
import AppKit
import Foundation
import Vision

struct Observation: Encodable {
  let text: String
  let confidence: Float
  let heightRatio: Double
}

struct Result: Encodable {
  let width: Int
  let height: Int
  let observations: [Observation]
}

let url = URL(fileURLWithPath: CommandLine.arguments[1])
guard let image = NSImage(contentsOf: url),
  let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil)
else {
  FileHandle.standardError.write("cannot read image\n".data(using: .utf8)!)
  exit(2)
}
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false
// Every script this Mac can read, so wording in another language cannot slip past unseen.
request.recognitionLanguages = try request.supportedRecognitionLanguages()
try VNImageRequestHandler(cgImage: cg).perform([request])
let found = (request.results ?? []).compactMap { item -> Observation? in
  guard let best = item.topCandidates(1).first else { return nil }
  return Observation(text: best.string, confidence: best.confidence, heightRatio: Double(item.boundingBox.height))
}
let data = try JSONEncoder().encode(Result(width: cg.width, height: cg.height, observations: found))
print(String(data: data, encoding: .utf8)!)
