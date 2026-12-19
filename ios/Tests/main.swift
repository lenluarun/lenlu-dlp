import Foundation

func plan(_ chapters:String) -> String? {
    SponsorCuts.instructions("LENLU_SEGMENTS:{\"duration\":10,\"sponsorblock_chapters\":[\(chapters)]}\nLENLU_FILE:example.mp4")
}
func segment(_ start: Double, _ end: Double, _ category:String = "sponsor") -> String {
    "{\"category\":\"\(category)\",\"type\":\"skip\",\"start_time\":\(start),\"end_time\":\(end)}"
}
precondition(SponsorCuts.instructions("LENLU_SEGMENTS:{}") == nil)
precondition(plan(segment(0,10)) == nil)
precondition(plan(segment(1,8,"intro")) == nil)
precondition(plan(segment(-5,2)) == nil)
let segments = [segment(4,6),segment(2,5),segment(1,3,"intro"),segment(9,11)].joined(separator:",")
precondition(plan(segments) == "ffconcat version 1.0\nfile source\ninpoint 0.0\noutpoint 2.0\nfile source\ninpoint 6.0\noutpoint 9.0\n")
print("SponsorBlock chapter checks passed")

precondition(HeaderSpacing.gap(above: 0) == 0)
precondition(HeaderSpacing.gap(above: 24) == 8)
precondition(HeaderSpacing.gap(above: 44) == CGFloat(44) / 3)
precondition(HeaderSpacing.gap(above: 59) == 16)
print("Status bar and sensor housing spacing checks passed")
