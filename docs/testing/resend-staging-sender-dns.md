# Staging sender DNS for FeedX and Idamans

The Resend dashboard for the Tokyo sending region lists three required DNS records for each domain. Each sender has its own DKIM public key. Both domains use the same two CNAME targets. Use **Auto** TTL and enter the relative host in the zone named above its table.

## FeedX · feedx.my

In Exabytes MY Client Area, open **Domains → Manage DNS → feedx.my**. Add these records to the existing zone. [Exabytes DNS guide](https://support.exabytes.com.my/en/support/solutions/articles/14000059394-how-to-manage-billing-system-dns-hosting-)

| Type | Host | Value |
|---|---|---|
| TXT | `resend._domainkey` | `p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQCZa8QRr/RZp1mgmEWbynCg1FhiM7+Rxa/CXGahhhqzDs/HymsV/+Qn7uumDmz3SBaDdFExDfT9WJeohHsxR8Niw9e385+Dqvl8DE4HUfhIw+Kw9wCKXzW3MczGp48HQdSZ1991oYkbSdkSKyYidI1+nV4RiyLQWIYFSYIrIe8w1wIDAQAB` |
| CNAME | `rsend` | `rsend-apne1.forge.rmta.net` |
| CNAME | `send` | `send.forge.rmta.net` |

Existing inbound mail routes to `feedx.my` with MX priority 0. Preserve that apex record.

## Idamans · idamans.com

In Namecheap, open **Domain List → idamans.com → Manage → Advanced DNS → Host Records**. Add the following TXT and CNAME records there. Preserve the existing **Email Forwarding** mail settings, five forwarding MX records and apex SPF policy. [Namecheap DNS guidance](https://www.namecheap.com/support/knowledgebase/article.aspx/10058/10/namecheap-dns-limits/)

| Type | Host | Value |
|---|---|---|
| TXT | `resend._domainkey` | `p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDnEOgm2GXQ3obwwoYuFyb7thLQ7AIfZKAwT3k7dvJbJN2dAwQJD2evCdsGJm+btRqlxvy4ws1jy741bRQRIF6T0WF5PGuq7me35oky0gtVznqAa/wDLIBYcy8FfBjY4bhWRB5PrgbOoQPEQqjEMWirvsOACL1jSCFy9RwM2PosUwIDAQAB` |
| CNAME | `rsend` | `rsend-apne1.forge.rmta.net` |
| CNAME | `send` | `send.forge.rmta.net` |

## Optional DMARC monitoring

The DNS owner can approve an initial monitoring policy separately for each domain. If the domain has no policy, add TXT host `_dmarc`, TTL **Auto**, value `v=DMARC1; p=none;`. Include an aggregate-report address only when a monitored destination is approved. A missing monitoring record permits controlled transport testing. [Resend DMARC guidance](https://resend.com/docs/dashboard/domains/dmarc)

## Check before and after publication

1. Compare the sheet with each domain’s current Resend **Enable Sending** values. A reissued DKIM key or changed provider target takes precedence.
2. Inspect the existing zone at `rsend`, `send` and `resend._domainkey` before saving. At 12:28 UTC on 30 November 2026, authoritative CNAME, A, AAAA, MX and TXT lookups at all four proposed CNAME hosts returned NXDOMAIN. Each CNAME requires its own host name. If any records have since appeared, resolve the conflict with the DNS owner first.
3. After publication, check that both aliases on each domain resolve to their corresponding targets and that each selector returns the domain’s complete public key. In Resend, open each domain and select **Verify DNS Records**. Wait for verified sending status on both.
4. Run the Staging provider readiness check and complete the signed transport and inbox tests in the owner checklist. [FeedX email readiness and acceptance](../contracts/transactional-email.md#operator-verification-and-rollback)

At 12:57 UTC on 30 November 2026, all three `mschosting.com` authorities and both `registrar-servers.com` authorities returned the exact published DKIM TXT and both CNAME targets for their respective zones. The apex MX and SPF records matched the pre-publication snapshot on every server.
