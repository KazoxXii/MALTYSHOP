// Fabrique un Reel (MP4 H.264, 1080x1920) à partir d'images, avec fondu enchaîné et léger zoom.
// Usage : swift instagram/diaporama.swift sortie.mp4 image1.png image2.png ...
import AVFoundation
import CoreGraphics
import ImageIO
import Foundation

let args = CommandLine.arguments
guard args.count >= 3 else { print("usage: diaporama sortie.mp4 images..."); exit(1) }
let out = URL(fileURLWithPath: args[1])
let paths = Array(args.dropFirst(2))
let W = 1080, H = 1920, FPS: Int32 = 30
let hold = 3.0, fade = 0.5

func load(_ p: String) -> CGImage {
  let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: p) as CFURL, nil)!
  return CGImageSourceCreateImageAtIndex(src, 0, nil)!
}
let images = paths.map(load)
try? FileManager.default.removeItem(at: out)
let writer = try! AVAssetWriter(outputURL: out, fileType: .mp4)
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
  AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: W, AVVideoHeightKey: H,
  AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 6_000_000, AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel]])
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32ARGB, kCVPixelBufferWidthKey as String: W, kCVPixelBufferHeightKey as String: H])
writer.add(input)
writer.startWriting(); writer.startSession(atSourceTime: .zero)

let bg = CGColor(red: 0.024, green: 0.18, blue: 0.56, alpha: 1)
func draw(_ ctx: CGContext, _ img: CGImage, _ t: Double, _ alpha: CGFloat) {
  // image centrée, largeur 1000 px, zoom lent de 1.00 à 1.06
  let z = 1.0 + 0.06 * t
  let w = 1000.0 * z, h = w * Double(img.height) / Double(img.width)
  ctx.setAlpha(alpha)
  ctx.draw(img, in: CGRect(x: (Double(W) - w) / 2, y: (Double(H) - h) / 2, width: w, height: h))
  ctx.setAlpha(1)
}
let perImage = Int((hold) * Double(FPS))
let total = perImage * images.count
for f in 0..<total {
  while !input.isReadyForMoreMediaData { usleep(2000) }
  var pb: CVPixelBuffer?
  CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &pb)
  CVPixelBufferLockBaseAddress(pb!, [])
  let ctx = CGContext(data: CVPixelBufferGetBaseAddress(pb!), width: W, height: H, bitsPerComponent: 8,
                      bytesPerRow: CVPixelBufferGetBytesPerRow(pb!), space: CGColorSpaceCreateDeviceRGB(),
                      bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue)!
  ctx.setFillColor(bg); ctx.fill(CGRect(x: 0, y: 0, width: W, height: H))
  let i = f / perImage
  let local = Double(f % perImage) / Double(FPS)
  draw(ctx, images[i], local / hold, 1)
  // fondu vers l'image suivante sur la dernière demi-seconde
  if i + 1 < images.count && local > hold - fade {
    draw(ctx, images[i + 1], 0, CGFloat((local - (hold - fade)) / fade))
  }
  CVPixelBufferUnlockBaseAddress(pb!, [])
  adaptor.append(pb!, withPresentationTime: CMTime(value: CMTimeValue(f), timescale: FPS))
}
input.markAsFinished()
let sem = DispatchSemaphore(value: 0)
writer.finishWriting { sem.signal() }
sem.wait()
print(writer.status == .completed ? "ok \(out.path)" : "erreur \(String(describing: writer.error))")
