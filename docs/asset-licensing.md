# Asset dependencies and licenses

Select an asset in its workspace. The inspector reports candidate references and nearby license files. Open **Document license** and record the original creator, source URL or internal identifier, exact license and version, attribution, commercial-use status and the evidence you checked. Leave ambiguous rights marked unverified.

## Example record

```text
Creator: Studio art team
Source: Art archive / props / bowl / original.blend
License and version: Unverified
Attribution: Check contributor agreement
Commercial use: Unverified
Evidence: Internal review ticket ART-45
```

For a pack, check each bundled model, texture, recording, font and sample. Record edits, dependencies, attribution wording, restrictions on source redistribution and whether the asset can ship in a commercial build. Keep the actual permission or receipt in an appropriate private location. Record an evidence reference instead of uploading confidential receipts or access keys. Review permissions before sharing via sync or providing files to a model.

The inspector matches project paths, same-directory filenames and Godot UID references in selected text formats. Individual files larger than 2 MB are skipped. The reverse scan has a 128 MB budget. Results can miss runtime paths, binary references, LFS objects that have not been downloaded and indirect dependencies. A nearby license file is a lead to inspect, never an automatic grant.

License notes are project records keyed by relative path. Recheck them when replacing, moving or branching an asset. They live locally and can sync to team members. They do not generate distribution notices. Keep required notices with the shipped project and review them before release. Shed's own commercial license is separate from rights in project assets.
