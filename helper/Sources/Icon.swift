import AppKit

/// The Tasks Things View mark: three task rows; the first one is checked.
/// Drawn in a 24×24 space (y down) so the menu bar icon, the app icon and the
/// plugin's SVG icon (src/icon.ts) share one shape.
enum Icon {
    static let rows: [(y: CGFloat, lineEnd: CGFloat)] = [(5, 21), (12, 18.5), (19, 15.5)]
    static let circleX: CGFloat = 4.5
    static let radius: CGFloat = 2.3
    static let lineStart: CGFloat = 9.5

    /// Draws the mark in `color`; `knockout` is drawn as the check inside the
    /// filled first circle (pass nil to punch a transparent hole instead).
    static func drawMark(in ctx: CGContext, lineWidth: CGFloat, color: CGColor, knockout: CGColor?) {
        ctx.setLineCap(.round)
        ctx.setLineJoin(.round)
        ctx.setLineWidth(lineWidth)
        ctx.setStrokeColor(color)
        ctx.setFillColor(color)
        for (i, row) in rows.enumerated() {
            let circle = CGRect(x: circleX - radius, y: row.y - radius, width: radius * 2, height: radius * 2)
            if i == 0 {
                ctx.fillEllipse(in: circle.insetBy(dx: -lineWidth / 2, dy: -lineWidth / 2))
            } else {
                ctx.strokeEllipse(in: circle)
            }
            ctx.move(to: CGPoint(x: lineStart, y: row.y))
            ctx.addLine(to: CGPoint(x: row.lineEnd, y: row.y))
            ctx.strokePath()
        }
        // The check inside the first circle.
        ctx.saveGState()
        if let knockout {
            ctx.setStrokeColor(knockout)
        } else {
            ctx.setBlendMode(.clear)
        }
        ctx.setLineWidth(lineWidth * 0.75)
        let y = rows[0].y
        ctx.move(to: CGPoint(x: circleX - 1.35, y: y + 0.1))
        ctx.addLine(to: CGPoint(x: circleX - 0.4, y: y + 1.05))
        ctx.addLine(to: CGPoint(x: circleX + 1.4, y: y - 0.95))
        ctx.strokePath()
        ctx.restoreGState()
    }

    /// Template image for the menu bar (macOS tints it for light/dark).
    static func menuBarImage() -> NSImage {
        let image = NSImage(size: NSSize(width: 18, height: 18), flipped: true) { rect in
            guard let ctx = NSGraphicsContext.current?.cgContext else { return false }
            ctx.scaleBy(x: rect.width / 24, y: rect.height / 24)
            drawMark(in: ctx, lineWidth: 1.9, color: NSColor.black.cgColor, knockout: nil)
            return true
        }
        image.isTemplate = true
        return image
    }

    static let top = CGColor(srgbRed: 0.33, green: 0.65, blue: 1.0, alpha: 1)
    static let bottom = CGColor(srgbRed: 0.15, green: 0.39, blue: 0.92, alpha: 1)

    /// The app icon at `pixels` square, following macOS's icon grid
    /// (an 824/1024 rounded tile with a soft shadow).
    static func appIconPNG(pixels: Int) -> Data? {
        let space = CGColorSpace(name: CGColorSpace.sRGB)!
        guard let ctx = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        let s = CGFloat(pixels)
        // Flip to y-down so the mark's coordinates read naturally.
        ctx.translateBy(x: 0, y: s)
        ctx.scaleBy(x: 1, y: -1)

        let tileSize = s * 824 / 1024
        let tile = CGRect(x: (s - tileSize) / 2, y: (s - tileSize) / 2 - s * 0.01, width: tileSize, height: tileSize)
        let path = CGPath(roundedRect: tile, cornerWidth: tileSize * 0.225, cornerHeight: tileSize * 0.225, transform: nil)

        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0, height: s * 0.012), blur: s * 0.03,
                      color: CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 0.3))
        ctx.addPath(path)
        ctx.setFillColor(bottom)
        ctx.fillPath()
        ctx.restoreGState()

        ctx.saveGState()
        ctx.addPath(path)
        ctx.clip()
        let gradient = CGGradient(colorsSpace: space, colors: [top, bottom] as CFArray, locations: [0, 1])!
        ctx.drawLinearGradient(gradient, start: CGPoint(x: 0, y: tile.minY), end: CGPoint(x: 0, y: tile.maxY), options: [])
        // A faint highlight along the top edge.
        ctx.setStrokeColor(CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.25))
        ctx.setLineWidth(s * 0.006)
        ctx.addPath(CGPath(roundedRect: tile.insetBy(dx: s * 0.003, dy: s * 0.003), cornerWidth: tileSize * 0.22,
                           cornerHeight: tileSize * 0.22, transform: nil))
        ctx.strokePath()

        // The mark, centered on the tile.
        let markSize = tileSize * 0.62
        ctx.translateBy(x: tile.midX - markSize / 2 + markSize * 0.03, y: tile.midY - markSize / 2)
        ctx.scaleBy(x: markSize / 24, y: markSize / 24)
        drawMark(in: ctx, lineWidth: 1.6, color: CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1), knockout: bottom)
        ctx.restoreGState()

        guard let image = ctx.makeImage() else { return nil }
        return NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
    }

    /// Writes an .iconset folder for `iconutil` (used by build.sh).
    static func writeIconset(to dir: String) throws {
        try FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        for points in [16, 32, 128, 256, 512] {
            for scale in [1, 2] {
                let name = scale == 1 ? "icon_\(points)x\(points).png" : "icon_\(points)x\(points)@2x.png"
                guard let png = appIconPNG(pixels: points * scale) else { throw HelperError("Could not draw icon.") }
                try png.write(to: URL(fileURLWithPath: dir).appendingPathComponent(name))
            }
        }
        // Beside the iconset (iconutil rejects extra files inside it).
        try menuBarPreviewPNG()?.write(to: URL(fileURLWithPath: dir).deletingLastPathComponent().appendingPathComponent("menubar-preview.png"))
    }

    /// The menu bar image at 4× on white, for checking the drawing (not part of the app).
    static func menuBarPreviewPNG() -> Data? {
        let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 72, pixelsHigh: 72, bitsPerSample: 8, samplesPerPixel: 4,
                                   hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
        NSColor.white.setFill()
        NSRect(x: 0, y: 0, width: 72, height: 72).fill()
        menuBarImage().draw(in: NSRect(x: 0, y: 0, width: 72, height: 72))
        NSGraphicsContext.restoreGraphicsState()
        return rep.representation(using: .png, properties: [:])
    }
}
