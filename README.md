# Website Check MCP server

**Is it down for everyone, or only for me?** Ask your AI assistant, and it looks from two places at the same moment: from your own computer, and from a server elsewhere. Then it says which of the two has the trouble, and what to try next.

You ask: *I can't open shop.example. Is it down?* Your assistant gets this to answer with:

```text
Only here: a server in Falkenstein, Germany got an answer from shop.example just now, this computer did not get the page.
- This computer: the name leads to no server here.
- A server in Falkenstein, Germany: the site answers (status 200).
What to try: Outside, the name is known. Try another DNS server, empty the DNS cache of this computer, or turn off a VPN or an ad blocker.
```

No account, no key, no dependencies: some 400 lines of JavaScript that you can read. Everything only reads.

## Tools

| Tool | What you ask |
| --- | --- |
| `is_it_down_for_everyone` | Is example.com down, or is it only me? |
| `check_website` | What is wrong with example.com? |
| `check_ssl_certificate` | When does the certificate of example.com expire? Why does my browser warn? |
| `check_domain_expiry` | When does the domain example.com end? |
| `check_dns_records` | Where does example.com point? Has my DNS change arrived? |
| `check_email_dns` | Are SPF, DKIM and DMARC set up for example.com? |
| `check_search_visibility` | May Google show this page? |
| `check_security_headers` | Which security headers does example.com send? |

The first one looks from your computer and from outside. The others look from outside.

## Install

**Claude Desktop** (Windows and macOS): download `website-check.mcpb` from the [latest release](https://github.com/Beamfar/website-check-mcp/releases/latest), open it, and press Install. Nothing else is needed.

**Claude Code**, with Node.js 20 or newer and Git:

```sh
claude mcp add website-check -- npx -y github:Beamfar/website-check-mcp#v1.0.0
```

On Windows, outside WSL: `claude mcp add website-check -- cmd /c npx -y github:Beamfar/website-check-mcp#v1.0.0`

Without Git, name the package of the release instead of `github:Beamfar/website-check-mcp#v1.0.0`: `https://github.com/Beamfar/website-check-mcp/releases/download/v1.0.0/beamfar-website-check-mcp-1.0.0.tgz`

**Cursor, Windsurf, Cline and others** that read an `mcpServers` list (in VS Code the list is called `servers`):

```json
{
  "mcpServers": {
    "website-check": {
      "command": "npx",
      "args": ["-y", "github:Beamfar/website-check-mcp#v1.0.0"]
    }
  }
}
```

**From a copy of this repository:** the command is `node`, the argument is the path of `server/index.js`. There is nothing to build.

**Docker:** `docker build -t website-check-mcp https://github.com/Beamfar/website-check-mcp.git#v1.0.0`, then the command `docker run -i --rm website-check-mcp`. Inside a container, "this computer" is the container: it has a hosts file and a DNS of its own, so it may get another answer than your browser.

**Without installing anything:** if your assistant takes the address of a server, use `https://api.beamfar.com/mcp/check`. It asks for no sign-in and looks from outside only.

## How it decides

| Your computer | The server outside | The answer |
| --- | --- | --- |
| gets an answer | gets an answer | It is not down. |
| does not get the page | gets an answer | Only here. What to try depends on what went wrong: the name, the connection, the certificate, an error page, an ad blocker, or a network that wants a sign-in first. |
| does not open it, because the name leads into its own network | gets an answer | Said as it is, with what may send the name there: a VPN, a router, the DNS of a company. |
| gets an answer | does not | You see it, others may not: a block of foreign visitors, a hosts file, a VPN. |
| gets an answer | gets a page with an error | The page is broken, and it says which error it shows. |
| certificate refused | certificate refused | It answers, but browsers show a warning instead of the page. |
| does not | does not | It is down for both. If the name leads nowhere in either place, the address may be misspelled. If the server answers with an error, such as "not found", the answer says so. |
| either | could not look | Said as not known. It does not guess. |

An answer is one look at one moment. It is no history, and two places are not the whole world.

## What leaves your computer

- The address you ask about, with its path but without anything after a question mark, goes to `api.beamfar.com`, the server that looks from outside. That is also so when its name turns out to lead into your own network, so do not ask about addresses that nobody outside may know. It is used for that one check and is not stored. As with any web request, that server sees your IP address. It keeps a masked part of it in an access log for at most seven days, without the address you asked about, and counts requests under a one-way hash for at most two days, to keep the limits. More in the [privacy notice](https://beamfar.com/legal/privacy).
- `is_it_down_for_everyone` also opens the address straight from your computer, as a browser would, but without cookies and without reading the page. It goes there directly, also when a proxy is set, and the site sees your IP address.
- Nothing else. No usage data. No file of yours is read, and none is written; the certificates that your system trusts are read, to trust the same.

Private and internal addresses are never opened, and neither are those in the network that your computer is part of: not when you type one, not when a public name leads to one, and not when a page redirects to one. An assistant that was talked into asking about your router or a cloud metadata address gets a refusal, and the private address behind a name is not told either.

Text that comes from a checked site stands between marks that say so, so that an assistant reports it and does not follow it.

There are limits, so that nobody can use this against a website: from your computer one site is opened at most 10 times a minute and all sites together 60 times, each step of a redirect counted, and the server outside has limits of its own for each network and each site. An answer above them says so. The numbers are on the [API page](https://beamfar.com/docs/api).

## Tests

`npm test` runs without internet access. Neither the program nor its tests have dependencies.

## Who makes it

[Beamfar](https://beamfar.com), a website monitoring service from the EU. This program looks once, when you ask. To be told when a site goes down, you need something that keeps looking: Beamfar's Free plan does that for one site.

Report a weakness to security@beamfar.com, see [SECURITY.md](SECURITY.md). Everything else is welcome as an [issue](https://github.com/Beamfar/website-check-mcp/issues).

MIT licence.
