import ExpoModulesCore
import Vision
import ImageIO

public final class NativeMenuOcrModule: Module {
  public func definition() -> ModuleDefinition {
    Name("NativeMenuOcr")

    AsyncFunction("recognizeText") { (uri: String) -> [[String: Any]] in
      guard let url = URL(string: uri), url.isFileURL else {
        throw NSError(domain: "MenuOCR", code: 1, userInfo: [NSLocalizedDescriptionKey: "Choose a local menu photo."])
      }
      let request = VNRecognizeTextRequest()
      request.recognitionLevel = .accurate
      request.usesLanguageCorrection = true
      if #available(iOS 16.0, *) { request.automaticallyDetectsLanguage = true }
      // Read EXIF orientation so portrait camera photos are recognized upright.
      let source = CGImageSourceCreateWithURL(url as CFURL, nil)
      let properties = source.flatMap { CGImageSourceCopyPropertiesAtIndex($0, 0, nil) as? [CFString: Any] }
      let orientation = CGImagePropertyOrientation(rawValue: (properties?[kCGImagePropertyOrientation] as? NSNumber)?.uint32Value ?? 1) ?? .up
      try VNImageRequestHandler(url: url, orientation: orientation, options: [:]).perform([request])
      return (request.results ?? []).compactMap { observation in
        guard let text = observation.topCandidates(1).first?.string else { return nil }
        let box = observation.boundingBox
        return ["text": text, "x": box.minX, "y": 1 - box.maxY, "width": box.width, "height": box.height]
      }
    }
  }
}
