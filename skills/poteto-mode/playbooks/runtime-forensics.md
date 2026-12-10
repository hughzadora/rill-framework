### Runtime forensics

1. Capture the matching signal on a process you are authorized to inspect. Use a CPU profile for a hot path, a heap snapshot for retention, or a browser performance trace for rendering.
2. Reduce the capture to the relevant samples. Identify the owner's code path and confirm the mechanism with a controlled comparison on the same surface.
3. Report the capture, source mapping, and evidence or uncertainty. Route implementation to [Bug fix](bug-fix.md) or [Perf issue](perf-issue.md) if requested.
