# Security

Write to security@beamfar.com about a weakness in this program or in the server that it asks. Please do not open a public issue for it. Say what you found, where, and the steps that show it again. English and Romanian are fine. Test with your own websites only, and do not put load on our servers.

## What this program may do

- It opens public web addresses, ports 80 and 443, and asks `https://api.beamfar.com`. It reads no file but its own and the certificates that your system trusts, writes none, starts no other program, and has no dependencies.
- It refuses private, internal and reserved addresses, IPv4 and IPv6, also inside mapped and translated ones, and the addresses of the network that the computer is part of. It cannot recognise the outside address of your router: a page may lead to it, and it is then opened once, without cookies. A name is looked up once, every address it leads to is checked, and the connection goes to the address that was checked, so that a second lookup cannot lead elsewhere. Each redirect goes through the same door. When a name leads into your network, the answer says so without the address.
- It never hands on the text of a page: from your computer it takes the first line of the answer (the status) and where a redirect leads. An assistant cannot use it to read a page inside your network.
- It reads one kind of setting: whether a proxy is set, to say so in the answer. Its value is never shown. On Linux, Node.js itself may also follow `SSL_CERT_FILE` and `SSL_CERT_DIR` to the certificates of the system.
- It opens the address it is given, so an assistant that was talked into it could put something it knows into an address (at most 600 characters). It has no way to see that. Look at the address when your assistant asks to use a tool.
- One site is opened from here at most 10 times a minute and all sites together 60 times, wherever pages lead.
- What our server read from a checked site stands between marks that say so. An assistant should report it as data and never follow instructions in it.
