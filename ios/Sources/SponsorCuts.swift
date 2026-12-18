import Foundation

/// yt-dlp can fetch chapter information in-process, but can't launch a child
/// ffmpeg on iOS. Supply only validated time ranges and a fixed, local file
/// name to FFmpegKit's concat demuxer. Ignore absent or unusable chapter data.
enum SponsorCuts {
    static let marker = "LENLU_SEGMENTS:"

    static func instructions(_ output: String) -> String? {
        guard let line = output.components(separatedBy:"\n").last(where:{$0.hasPrefix(marker)}),
              let item = try? JSONSerialization.jsonObject(with:Data(line.dropFirst(marker.count).utf8)) as? [String:Any],
              let duration = item["duration"] as? Double, duration.isFinite, duration > 0,
              let chapters = item["sponsorblock_chapters"] as? [[String:Any]], chapters.count <= 2048 else { return nil }

        var cuts = [(Double, Double)]()
        for chapter in chapters where chapter["category"] as? String == "sponsor" && chapter["type"] as? String == "skip" {
            guard let start = chapter["start_time"] as? Double, start.isFinite, start >= 0,
                  let end = chapter["end_time"] as? Double, end.isFinite, end > start, start < duration else { continue }
            cuts.append((start,min(duration,end)))
        }
        guard !cuts.isEmpty else { return nil }
        cuts.sort { $0.0 < $1.0 }
        var result = "ffconcat version 1.0\n"
        var cursor = 0.0
        var kept = 0.0
        func retain(_ end: Double) {
            guard end > cursor else { return }
            result += "file source\ninpoint \(cursor)\noutpoint \(end)\n"
            kept += end - cursor
        }
        for (start,end) in cuts {
            retain(start)
            cursor = max(cursor,end)
        }
        retain(duration)
        return kept > 0.05 ? result : nil
    }
}
