### Feature

1. Trace the subsystem and state the user-observable behavior. Use `architect` when behavior crosses a boundary and prototype unresolved feasibility questions.
2. Give each independent implementation slice an owner, checkout, acceptance condition, and relevant interfaces. Keep coupled edits with one owner. Use `arena` only when competing designs would inform the choice. Work directly when delegation is unavailable.
3. Verify the requested behavior on the matching surface and run relevant regression checks. Use `interrogate` when the design remains contested. Review delegated changes yourself.
4. Follow [Opening a PR](opening-a-pr.md) when delivery is authorized.
