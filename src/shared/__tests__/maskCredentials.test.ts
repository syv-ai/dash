import { describe, expect, it } from 'vitest';
import { expectLinear } from '@main/utils/__tests__/helpers/linearTime';
import { maskCommandSecrets, maskCredentials } from '../maskCredentials';

describe('maskCredentials', () => {
  it("masks a URL's user info up to the last @ before its host, and scp-style users", () => {
    expect(maskCredentials("for 'https://me:s3cr3t!x@dev.azure.com/o/p'")).toBe(
      "for 'https://***@dev.azure.com/o/p'",
    );
    expect(maskCredentials('https://me:p@ss@host/r')).toBe('https://***@host/r');
    expect(maskCredentials("from 'deploy@git.example.com:o/r.git'")).toBe(
      "from '***@git.example.com:o/r.git'",
    );
  });

  it('masks token-like query parameters in any URL', () => {
    expect(
      maskCredentials(
        "at 'https://h/o/r.git?private_token=abc&ref=main' and https://h/x?access_token=def#top, https://b/blob?sv=1&sig=ghi",
      ),
    ).toBe(
      "at 'https://h/o/r.git?private_token=***&ref=main' and https://h/x?access_token=***#top, https://b/blob?sv=1&sig=***",
    );
  });

  it('masks a parameter that holds a secret’s name anywhere', () => {
    expect(
      maskCredentials('https://h/x?authcode=a&accesskeyid=b&tokenvalue=c&sigv4=d&ref=main'),
    ).toBe('https://h/x?authcode=***&accesskeyid=***&tokenvalue=***&sigv4=***&ref=main');
  });

  it('masks a personal access token’s and a password’s parameter, and no path', () => {
    expect(
      maskCredentials(
        'https://h/x?pat=abc&pass=d&pwd=e&db_pwd=f&passphrase=g&path=src&compat=1&bypass=1',
      ),
    ).toBe(
      'https://h/x?pat=***&pass=***&pwd=***&db_pwd=***&passphrase=***&path=src&compat=1&bypass=1',
    );
  });

  it('masks a password’s parameter whose short name ends a longer word', () => {
    expect(
      maskCredentials('https://h/x?userpass=a&dbpwd=b&dbPass=c&compass=n&passive=1&multipass=2'),
    ).toBe('https://h/x?userpass=***&dbpwd=***&dbPass=***&compass=n&passive=1&multipass=2');
  });
});

it('masks a long command in linear time', () => {
  for (const part of [
    'a',
    '-',
    '\\012',
    '?key',
    '--a ',
    '--a=',
    'a=',
    '?a=',
    ' ',
    '--token ',
    "'",
    'aA',
    '-token ',
    '-a-token',
    '--passphrase ',
    'a-key: ',
    'a-',
    'Cookie: a; ',
    'Authorization: a ',
    'Authorization: a="',
    '-H ',
    '-----BEGIN A',
    '-----BEGIN A-----',
    '-----END ',
    '\\012a',
    '\\012 ',
  ]) {
    expectLinear((n) => `x --a${part.repeat(n)}`, maskCommandSecrets);
  }
});

it.each([
  ['-', 'H'],
  ['x ', '-H'],
  ['x', ' -c'],
  ['x', ' a='],
  ['x', '; http '],
  ['x ', '/bin/http a-key:b '],
  ['http ', 'a-key:b '],
  ['http ', 'Authorization:a '],
  ['x ', '"'],
  ['x ', '\\'],
  ['x "a', '\\'],
  ['x ', '\\"'],
  ['x ', '"token":'],
  ['x ', '"token":"'],
  ['x ', '"token":"a",'],
  ['x ', '\\"token\\":\\"a'],
  ['x {"token":"', '\\'],
  ['x {"token":"', '\\"'],
  ['x ', '"--token","'],
  ['x "a"', ' '],
  ['x "-', 'a'],
  ['curl -u', 'a'],
  ['curl -', 'u'],
  ['curl -:', 'u'],
  ['curl ', '-u:'],
  ['curl ', '-au'],
  ['curl ', '"-a'],
  ['curl -u', ' '],
  ['curl ', '-u '],
  ['curl ', '-u a:'],
  ['curl ', '-u "a:'],
  ['curl ', '-u"a '],
  ['curl ', '"-u'],
  ['curl ', '"-u","'],
  ['curl "-u"', ' '],
  ['curl ', '\\"-u\\",\\"'],
  ['curl "-u","', '\\'],
  ['x ', 'curl '],
  ['x ', ' && '],
  ['curl ', '\\012'],
  ['x ', '-a pass:'],
  ['x ', '-a'],
  ['x ', 'mysql '],
  ['x ', 'mysql -p" '],
  ['mysql ', '-p1:'],
  ['mysql ', '-pa '],
  ['mysql -p', '1'],
])('masks %j and a long run of %j in linear time', (start, part) => {
  expectLinear((n) => `${start}${part.repeat(n)}`, maskCommandSecrets);
});

// Command lines as `ps` prints them: the arguments' own quotes are gone, and only
// those inside a shell's script are left.
describe('maskCommandSecrets', () => {
  it.each([
    ['npx x --api-key sk-123 --port 3', 'npx x --api-key *** --port 3'],
    ['npx x --apiKey=sk-123', 'npx x --apiKey=***'],
    ['ngrok --authtoken 2abc http 80', 'ngrok --authtoken *** http 80'],
    ['x --GITHUB_TOKEN ghp_1 run', 'x --GITHUB_TOKEN *** run'],
    ['a --client-secret=-x= --db.password  p@ss/w', 'a --client-secret=*** --db.password  ***'],
    ['a --passwd x --auth me:pw', 'a --passwd *** --auth ***'],
    ['a --credentials x --azure-pat y', 'a --credentials *** --azure-pat ***'],
    ['mcp --auth-token Bearer eyJ.a.b --port 3', 'mcp --auth-token *** --port 3'],
    [
      'curl -H Authorization: Bearer eyJ.a.b https://h/x',
      'curl -H Authorization: Bearer *** https://h/x',
    ],
    [
      'curl -H Authorization: Basic bWU6cHc= https://h/x',
      'curl -H Authorization: Basic *** https://h/x',
    ],
    ['sh -c a --token "two words" b', 'sh -c a --token *** b'],
    ['psql postgres://me:pw@db:5432/app', 'psql postgres://***@db:5432/app'],
    [
      'my title    HOME=/Users/me GITHUB_TOKEN=ghp_1 PATH=/bin:/usr/bin DASH_TOKEN=abc TERM=xterm',
      'my title    HOME=/Users/me GITHUB_TOKEN=*** PATH=/bin:/usr/bin DASH_TOKEN=*** TERM=xterm',
    ],
    [
      'AWS_ACCESS_KEY_ID=AKIA1 SECRET_KEY_BASE=f00 run',
      'AWS_ACCESS_KEY_ID=*** SECRET_KEY_BASE=*** run',
    ],
    [
      'docker run -e API_KEY=k --env=DB_PASSWORD=p img',
      'docker run -e API_KEY=*** --env=DB_PASSWORD=*** img',
    ],
    ['java -Dapi.token=x -jar a.jar', 'java -Dapi.token=*** -jar a.jar'],
    [`sh -c TOKEN="two words" AUTH=Bearer eyJ.a run`, 'sh -c TOKEN=*** AUTH=*** run'],
    ['curl https://h/x?private_token=abc&ref=main', 'curl https://h/x?private_token=***&ref=main'],
    // Named for a secret, whatever they mean to their program: masked to be safe.
    ['node --use-token server.js', 'node --use-token ***'],
    ['ls --sort-key name', 'ls --sort-key ***'],
    ['SSH_AUTH_SOCK=/tmp/s MONKEY=1 run', 'SSH_AUTH_SOCK=*** MONKEY=*** run'],
    ['MYSQL_PWD=x mysql', 'MYSQL_PWD=*** mysql'],
    ['PGPASS=x psql', 'PGPASS=*** psql'],
    ['SESSION_COOKIE=abc run', 'SESSION_COOKIE=*** run'],
    ['DB_PASS=x run', 'DB_PASS=*** run'],
    ['MYPASS2=x run', 'MYPASS2=*** run'],
    ['SIGNATUREV2=a AWS_SIGNATUREHEX=b run', 'SIGNATUREV2=*** AWS_SIGNATUREHEX=*** run'],
    ['x --cookie abc', 'x --cookie ***'],
    ['API_KEY2=x dbPassword1=y run', 'API_KEY2=*** dbPassword1=*** run'],
    ['GH_PAT2=x MYSQL_PWD1=y run', 'GH_PAT2=*** MYSQL_PWD1=*** run'],
    [
      'SECRETKEYBASE=a ACCESSKEYID=b APIKEYVALUE=c run',
      'SECRETKEYBASE=*** ACCESSKEYID=*** APIKEYVALUE=*** run',
    ],
    [
      'TOKENVALUE=a SECRETVALUE=b KEYVALUE=c run',
      'TOKENVALUE=*** SECRETVALUE=*** KEYVALUE=*** run',
    ],
    ['AUTHCODE=a PASSWORDHASH=b SIGV4=c run', 'AUTHCODE=*** PASSWORDHASH=*** SIGV4=*** run'],
    ['GITHUBTOKENVALUE=a ENCRYPTIONKEYV2=b run', 'GITHUBTOKENVALUE=*** ENCRYPTIONKEYV2=*** run'],
    [
      'CREDENTIALSJSON=a AUTHORIZATIONHEADER=b run',
      'CREDENTIALSJSON=*** AUTHORIZATIONHEADER=*** run',
    ],
    ['x --pat2 a --azure-pat3=b', 'x --pat2 *** --azure-pat3=***'],
    ['x --passWord a --pass b', 'x --passWord *** --pass ***'],
    ['API_KEYS=a,b run', 'API_KEYS=*** run'],
    ['sqlcmd UID=sa;PWD=hunter2', 'sqlcmd UID=sa;PWD=***'],
    ['title OLDPWD=/a\\012TOKEN=x', 'title OLDPWD=/a\\012TOKEN=***'],
    // macOS's `ps` prints a newline as `\012` and a tab as `\011`.
    ['sh -c run \\012--token S3CRET', 'sh -c run \\012--token ***'],
    [
      'sh -c run \\012\\011--api-key x\\012\\011--port 3',
      'sh -c run \\012\\011--api-key ***\\012\\011--port 3',
    ],
    [
      'sh -c a --token x\\012--api-key y\\012TOKEN=z',
      'sh -c a --token ***\\012--api-key ***\\012TOKEN=***',
    ],
    ['title TOKEN=ab\\012cd== TERM=xterm', 'title TOKEN=*** TERM=xterm'],
    [
      'curl -H Authorization: token ghp_1 https://h/x',
      'curl -H Authorization: token *** https://h/x',
    ],
    ['curl -H Authorization: ghp_1 https://h/x', 'curl -H Authorization: *** https://h/x'],
    ['curl -H PRIVATE-TOKEN: glpat-1 https://h/x', 'curl -H PRIVATE-TOKEN: *** https://h/x'],
    ['curl -H X-API-Key:sk-1 https://h/x', 'curl -H X-API-Key:*** https://h/x'],
    [`sh -c curl -H 'X-Api-Key: sk-1' https://h/x`, `sh -c curl -H 'X-Api-Key: ***' https://h/x`],
    ['curl -H Cookie: sid=a; id=b https://h/x', 'curl -H Cookie: *** https://h/x'],
    ['curl -H Authorization: Key S3C https://h/x', 'curl -H Authorization: Key *** https://h/x'],
    ['curl -H Authorization: SSWS S3C -v', 'curl -H Authorization: SSWS *** -v'],
    ['curl -H Authorization: Bot S3C', 'curl -H Authorization: Bot ***'],
    ['curl --header=Authorization:GenieKey S3C', 'curl --header=Authorization:GenieKey ***'],
    ['curl -H Authorization: Bearer S3C h.io/x', 'curl -H Authorization: Bearer *** h.io/x'],
    // No scheme but the secret itself, before a host with no `https://`.
    ['curl -H Authorization: ghp_1 h.io/x', 'curl -H Authorization: ***'],
    ['curl -H Authorization: supersecret localhost:3000/api', 'curl -H Authorization: ***'],
    ['curl -H Authorization: supersecret https://h/x', 'curl -H Authorization: *** https://h/x'],
    ['curl -H authorization: NEGOTIATE S3C h.io/x', 'curl -H authorization: NEGOTIATE *** h.io/x'],
    ['curl -sH X-Api-Key:abc123 h.io', 'curl -sH X-Api-Key:*** h.io'],
    ['curl -s4HAUTHORIZATION:abc123 -v', 'curl -s4HAUTHORIZATION:*** -v'],
    ['http h.io X-API-Key:abc123', 'http h.io X-API-Key:***'],
    ['http GET h.io Authorization:supersecret', 'http GET h.io Authorization:***'],
    ['uv run http h.io X-API-Key:abc', 'uv run http h.io X-API-Key:***'],
    ['https h.io Authorization:Bearer S3C a=b', 'https h.io Authorization:Bearer *** a=b'],
    [
      'python3 /opt/homebrew/bin/http h.io X-API-Key:abc a=b',
      'python3 /opt/homebrew/bin/http h.io X-API-Key:*** a=b',
    ],
    [
      'sh -c A=1 http h.io X-API-Key:abc && npm run build-key:prod',
      'sh -c A=1 http h.io X-API-Key:*** && npm run build-key:prod',
    ],
    [
      'curl -H Authorization: AWS4-HMAC-SHA256 Credential=A/b, Signature=c https://h/x',
      'curl -H Authorization: AWS4-HMAC-SHA256 *** https://h/x',
    ],
    [
      'curl -H Authorization: Digest username="bob", realm="x y", response="S3C" https://h/x',
      'curl -H Authorization: Digest *** https://h/x',
    ],
    ['curl -H apikey:S3C https://h/x', 'curl -H apikey:*** https://h/x'],
    [`sh -c curl -H 'token:S3C' https://h/x`, `sh -c curl -H 'token:***' https://h/x`],
    ['curl -HX-Api-Key:S3C -v', 'curl -HX-Api-Key:*** -v'],
    ['curl -HX-Api-Key: S3C -v', 'curl -HX-Api-Key: *** -v'],
    ['curl --header "apikey:S3C" -v', 'curl --header "apikey:***" -v'],
    ['curl --header=apikey:S3C -v', 'curl --header=apikey:*** -v'],
    ['x -token abc --port 3', 'x -token *** --port 3'],
    ['x -api-key=abc -v', 'x -api-key=*** -v'],
    ['x --use-token -token abc', 'x --use-token -token ***'],
    ['x --db-pwd abc --pwd hunter2', 'x --db-pwd *** --pwd ***'],
    ['curl https://h/x?pass=a&pwd=b&ref=main', 'curl https://h/x?pass=***&pwd=***&ref=main'],
    [
      'x --private-key -----BEGIN RSA PRIVATE KEY-----\\012MIIE+/a==\\012-----END RSA PRIVATE KEY-----\\012 --port 3',
      'x --private-key ***\\012 --port 3',
    ],
    ['x -----BEGIN PRIVATE KEY-----\\012MIIE cut off', 'x ***'],
    ['x --passphrase correct horse battery staple --port 3', 'x --passphrase *** --port 3'],
    ['gpg --passphrase correct horse -d a.gpg', 'gpg --passphrase *** -d a.gpg'],
    [
      'title SSH_KEY_PASSPHRASE=correct horse TERM=xterm',
      'title SSH_KEY_PASSPHRASE=*** TERM=xterm',
    ],
    // Whether `run` is a word of it can't be told.
    ['SSH_KEY_PASSPHRASE=x run', 'SSH_KEY_PASSPHRASE=***'],
    [
      'claude --mcp-config {"mcpServers":{"x":{"headers":{"X-API-Key":"S3C"},"env":{"API_KEY":"S3C","TOKEN_VALUE":"S3C","MODE":"a"}}}} -p hi',
      'claude --mcp-config {"mcpServers":{"x":{"headers":{"X-API-Key":"***"},"env":{"API_KEY":"***","TOKEN_VALUE":"***","MODE":"a"}}}} -p hi',
    ],
    [
      'x {"Authorization": "Bearer S3C", "url": "h"} {"Authorization":"S3C"}',
      'x {"Authorization": "Bearer ***", "url": "h"} {"Authorization":"***"}',
    ],
    ['x {"password":"a \\"b\\\\","port":1}', 'x {"password":"***","port":1}'],
    ['x {"password":12345,"maxTokens":4096}', 'x {"password":***,"maxTokens":4096}'],
    ['x {"token":"cut o', 'x {"token":"***'],
    [
      'sh -c x "{\\"apiKey\\":\\"a\\\\\\"b\\",\\"Authorization\\":\\"Bearer c\\",\\"m\\":\\"n\\"}"',
      'sh -c x "{\\"apiKey\\":\\"***\\",\\"Authorization\\":\\"Bearer ***\\",\\"m\\":\\"n\\"}"',
    ],
    [
      'x {"args":["-y","srv","--api-key","S3C","--port","3"]}',
      'x {"args":["-y","srv","--api-key","***","--port","3"]}',
    ],
    [
      'x {"//registry.npmjs.org/:_authToken":"S3C"}',
      'x {"//registry.npmjs.org/:_authToken":"***"}',
    ],
    ['curl -u user:S3C https://h/x', 'curl -u *** https://h/x'],
    ['curl -u :S3Cpat https://dev.azure.com/o', 'curl -u *** https://dev.azure.com/o'],
    ['curl https://h/x -u sk_live_S3C:', 'curl https://h/x -u ***'],
    ['curl -u ghp_S3C:x-oauth-basic https://h/x', 'curl -u *** https://h/x'],
    [
      '/usr/bin/curl -uuser:S3C -fsSLOu user:S3C -sSuuser:S3C h',
      '/usr/bin/curl -u*** -fsSLOu *** -sSu*** h',
    ],
    [
      'curl --user 1:2 --proxy-user=p:S3C -U C:\\S3C h',
      'curl --user *** --proxy-user=*** -U *** h',
    ],
    [
      'curl -A Mozilla/5.0 (Macintosh; Intel) -u me:S3C h',
      'curl -A Mozilla/5.0 (Macintosh; Intel) -u *** h',
    ],
    [`sh -c curl --user me:"S3 C" h`, `sh -c curl --user *** h`],
    [`sh -c curl -u 'user:S3 C' h`, `sh -c curl -u *** h`],
    ['curl -d {\\012"a":1\\012} -u me:S3C h', 'curl -d {\\012"a":1\\012} -u *** h'],
    ['mysql -e select 1\\012from a -pS3C', 'mysql -e select 1\\012from a -p***'],
    ['C:\\Windows\\System32\\curl.exe -u me:S3C h', 'C:\\Windows\\System32\\curl.exe -u *** h'],
    ['docker run curlimages/curl -u me:S3C h', 'docker run curlimages/curl -u *** h'],
    ['sh -c T=$(curl -s -u me:S3C h | jq -r .t)', 'sh -c T=$(curl -s -u *** h | jq -r .t)'],
    ['sh -c x=`curl -u me:S3C h`', 'sh -c x=`curl -u *** h`'],
    ['sh -c x=$(mysql -uroot -pS3C -e q)', 'sh -c x=$(mysql -uroot -p*** -e q)'],
    ['x {"args":["curl","-u","me:S\\"3C","h"]}', 'x {"args":["curl","-u","***","h"]}'],
    [
      'sh -c "[\\"curl\\",\\"-u\\",\\"me:S3C\\",\\"h\\"]"',
      'sh -c "[\\"curl\\",\\"-u\\",\\"***\\",\\"h\\"]"',
    ],
    [
      'openssl pkcs12 -passin pass:S3C -passout pass:S3C -in a.p12',
      'openssl pkcs12 -passin pass:*** -passout pass:*** -in a.p12',
    ],
    ['mysql -uroot -pS3C db', 'mysql -uroot -p*** db'],
    ['/usr/local/mysql/bin/mysqldump -p1234 db', '/usr/local/mysql/bin/mysqldump -p*** db'],
    ['mysql -e select 1; select 2 -pS3C', 'mysql -e select 1; select 2 -p***'],
    [`sh -c mysql -p'S3 C' db | ssh -p22 h`, `sh -c mysql -p*** db | ssh -p22 h`],
    ['x {"command":["mariadb-dump","-pS3C","db"]}', 'x {"command":["mariadb-dump","-p***","db"]}'],
    ['x --dbpwd S3C --userpass=S3C', 'x --dbpwd *** --userpass=***'],
    ['DBPWD=S3C OLDPWD=S3C run', 'DBPWD=*** OLDPWD=*** run'],
    [`sh --init 'x --token "a b"' --port 3`, `sh --init 'x --token ***' --port 3`],
  ])('%s', (command, masked) => {
    expect(maskCommandSecrets(command)).toBe(masked);
  });

  it.each([
    'cp --token --verbose',
    'NODE_ENV=production PATH=/bin:/opt/key TOKEN= node app.js',
    'x --token-file=/run/token',
    'vite --no-token build',
    'x --token-file /run/token --key-id 7',
    'git log --author me --path src --compat 1',
    'node app.js --keyboard da --port 3',
    'docker run postgres@sha256:0a1b',
    'pnpm add react@npm:preact',
    'KEYBOARD=us run',
    'AUTHOR=me git commit',
    'KEYCLOAK_URL=http://k run',
    'TOKENIZERS_PARALLELISM=false python',
    'MONKEYPATCH=1 run',
    'GIT_AUTHOR_NAME=me COAUTHORS=you DESIGN=1 SIGNAL=9 run',
    'PWD=/Users/me OLDPWD=/tmp run',
    'COMPAT=1 run',
    'GIT_ASKPASS=/a.sh SSH_ASKPASS=/b.sh VSCODE_GIT_ASKPASS_NODE=/node code .',
    'COMPASS=north BYPASS=1 run',
    'claude --max-tokens 4096 --max-thinking-tokens=31999',
    'jq --sort-keys .foo',
    'x --hotkeys on --bypass y',
    'x --pwd /path pwd=/a PWD="/a b"',
    'title TERM=xterm\\012PWD=/x',
    'npm run auth:login',
    'npm run test:auth',
    'docker run acme/token:latest',
    'docker run --name http my-auth:latest',
    'http localhost:3000/api name:x',
    'npm run build-key:prod',
    'make sign-key:all',
    'docker run my-auth:latest',
    'x --pwd C:\\a --pwd ~/a --pwd ./a PWD=C:\\a PWD=~/a PWD="./a"',
    'docker run -v /a/key:/b ghcr.io/o/my-auth:latest',
    'C:\\012\\node.exe C:\\app\\key.js /port:3',
    'x -compat y -keyboard us -no-token b',
    'node a.js author: me',
    'claude --settings {"model":"opus","maxTokens":4096,"author":"me","env":{"PWD":"/a","MODE":"key"}}',
    'x {"token":"","password":null,"keyboard":"us","auth":{"type":"none"}}',
    'x ["--api-key","--port","3","--no-auth","a"]',
    'x "a": "b", "c"',
    'eslint --rule {"key-spacing":"error","sort-keys":"off"}',
    'docker run -u node:node img',
    'docker run --name curl -u node:node img',
    'rsync -u host:/srv /b',
    'mvn -U clean:clean',
    'java -url:jdbc:x',
    'curl -XPUT -HUser-Agent:x --user-agent a:b https://h/x | sudo -u me tee f',
    'curl h && docker run -u node:node img',
    'go test -run mysql -parallel 4',
    'find . -name mysql -prune',
    'ffmpeg -multipass 2 -lowpass 200 --highpass=9',
    'docker run -u 1000:1000 --user 0:0 img',
    'docker run --user node img:latest',
    'sudo -u me ls a:b',
    'git push -u origin main:main',
    'python -u C:\\a.py',
    'python -u -m uvicorn main:app',
    'x -u https://h/x --user-agent a:b --users a:b',
    'rsync -avu h:/a /b',
    'x --cpu 0:3 -cpu a:b',
    'openssl rsa -passin env:PW -passout file:/a',
    'npm run pass:all',
    'ssh -p 22 h',
    'ssh -p22 h',
    'mkdir -p dir',
    'docker -p 80:80',
    'docker run --name mysql -p3306:3306 mysql:8',
    'tar -C /var/lib/mysql -pxzf a.tgz',
    'docker run --name mysql -p127.0.0.1:3306:3306 mysql:8',
    'mysql -u root -p db',
    'mysql -P3306 db && ssh -p22 h',
    'mysqld --port=3306 -patch',
    'tar -C /var/lib/mysql -pxzf a.tgz',
  ])('leaves %s alone', (command) => {
    expect(maskCommandSecrets(command)).toBe(command);
  });
});
