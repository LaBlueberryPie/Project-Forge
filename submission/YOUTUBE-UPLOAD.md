# YouTube upload: Release Receipt demo (v3)

Video file: `release-receipt-codegeist-demo-v3.mp4` (kept outside the repository; SHA-256 `376f6638cf6435597c9d1684ab21622524018766ea1489a664ab53e396372d53`)
Length 2:38.7 · 1920×1080 · 25 fps · H.264 · silent (the audio track is digital silence) · 13.3 MB

Upload as **Public** (the Codegeist rules ask for a public video). Add the YouTube URL to Devpost once it is live.

## Title

Release Receipt: Tamper-Evident Release Verification for Jira and Rovo | Codegeist 2026

## Description

Paste everything inside the box. 3,148 characters (YouTube allows 5,000), no angle brackets.

```text
This release was approved. Then someone changed the test evidence. Release Receipt catches the change and blocks the Jira transition.

Release Receipt is a Jira Cloud app built on Atlassian Forge by Static Signal Ltd for Codegeist 2026 (Apps for Software Teams). On every release ticket it checks that each linked test report covers the build about to ship and passed. It reads Jira as the person looking, so a report you can't open is "Can't verify", never a pass.

• Seal receipt writes the proof to Forge storage, not onto the issue, so editing a Jira ticket can't rewrite it.
• If the evidence changes, the panel says Receipt broken and lists what changed.
• The Release Receipt workflow gate refuses the move to Done until the evidence is verified and the receipt is intact.
• The project page groups every release verdict by fix version.
• The Release Receipt Rovo agent answers "Is this release verified?" and "Which releases are not ready to ship?" with the same verdict as the panel. Its two read-only actions are also available to other agents through Atlassian MCP.

No Jira write access and no calls outside Atlassian. Scope: Release Receipt checks recorded Jira build IDs and whether sealed evidence has changed. It does not hash build files or stop deployments made outside Jira. All demo data is fictional.

Chapters
0:00 Intro and seal receipt
0:22 Workflow gate allows Done
0:38 Evidence changed
0:53 Receipt broken
1:07 Done blocked
1:24 Wrong build
1:47 Hidden evidence and project page
2:05 Rovo agent

Source code and testing instructions: https://github.com/LaBlueberryPie/Project-Forge

Install link (Jira Cloud, site admin):
https://developer.atlassian.com/console/install/4bf32fe9-8a7d-48a2-990c-f607635a080b?signature=AYABeCH5%2FjJloLCoZ%2BuhSwEqFpIAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBIGvG8Ju66eNEjfXFp1hCGQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDIPvphydeSurwu4iewIBEIA7Bp9QqCzX4vUOxH1WMTdjzlZHkL%2FGtoLfzINOT%2FkpYu8jHGGYXWZXKxReJSasbdylAOTNgIfGRgHlL8EAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgF7%2FYwzhdhkGt%2Fze2L2e2MCAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMvCO5geVOoRlOi%2FbWAgEQgDuAkhQVi%2BYmT%2BidGobPz8O5UF%2FiUTvl35l1ZEC%2BH7lFuQtoHNphw9SrrM4G0w7DjNO6sOWcZK6v%2FXexggAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfeTz84xgm0C67rmz8o1Wz8AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwgMCWxaYP6NjUrUccCARCAOxiCMhPcv3gX0ZUd1Sz19vA%2By%2BwgeGBhwp4SungM1tbpqff1a%2FFOz7UfsUfCPSjOhaJgiatvoOXI3hdFAgAAAAAMAAAQAAAAAAAAAAAAAAAAAHZFWCf94056lJjl16WB%2Bbr%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADI6nGJ2EDXPlci2RgyNET31xnhYOX7prlbrgZ%2BpLLcKj9WIBG8lqzSISz2R0RvPj25YE3PxRq110%2F0QOFAWIKymDTM%3D&product=jira

Static Signal Ltd · staticsignal.co.uk
```

## Tags

Release Receipt, Static Signal, Atlassian, Codegeist 2026, Codegeist, Jira, Jira Cloud, Atlassian Forge, Forge app, Rovo, Rovo agent, Atlassian MCP, MCP, release management, release readiness, software release, test evidence, tamper evident, workflow validator, developer tools

## Chapters

YouTube only shows chapters when the first starts at 0:00 and every chapter is at least
10 seconds long. Four of the eleven beats in `DEMO-v3.md` are shorter (the intro, hidden
evidence, project page and outro), so they are merged into eight chapters. Times were
checked against where each caption changes in the uploaded file (SHA-256 above):

| Chapter | Starts | Caption changes at | Length |
| --- | --- | --- | --- |
| Intro and seal receipt | 0:00 | (title card until 0:05.2) | 22 s |
| Workflow gate allows Done | 0:22 | 0:21.5 | 16 s |
| Evidence changed | 0:38 | 0:37.7 | 15 s |
| Receipt broken | 0:53 | 0:52.9 | 14 s |
| Done blocked | 1:07 | 1:07.1 | 17 s |
| Wrong build | 1:24 | 1:24.2 | 23 s |
| Hidden evidence and project page | 1:47 | 1:46.6 | 18 s |
| Rovo agent | 2:05 | 2:05.0 (outro card from 2:32.7) | 34 s |
