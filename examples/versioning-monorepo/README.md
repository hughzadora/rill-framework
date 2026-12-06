# Independent component version streams

This fixture demonstrates two independently versioned components in one repository:

```text
apps/web/package.json      → version 1.2.3 → tag web/v1.2.3
packages/ui/package.json   → version 1.2.3 → tag ui/v1.2.3
```

Both components can use the same SemVer value because their annotated Git tags have distinct namespaces. Each tag points to the exact commit accepted for that component; tags are never moved or overwritten. The fixture demonstrates naming only and does not create release tags in the Rill Framework repository.
