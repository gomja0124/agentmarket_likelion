#Requires -Version 7.5
param([switch]$IncludeSaved)
# Runs only against the isolated fixture server, without a model turn or a global config edit.
$ErrorActionPreference = 'Stop'
$origin = 'http://127.0.0.1:4317'
$headers = @{ Origin = $origin }
$session = Invoke-RestMethod "$origin/web/login" -Method Post -Headers $headers -SessionVariable cookies -ContentType 'application/json' -Body '{"loginName":"local-buyer","password":"local-test-only"}' -MaximumRedirection 0
$headers['X-CSRF-Token'] = $session.csrfToken
$web = @{ Headers = $headers; WebSession = $cookies; MaximumRedirection = 0 }
$utf8 = [Text.UTF8Encoding]::new($false)
$homeDir = New-Item -ItemType Directory -Force -Path (Join-Path $PSScriptRoot '../.local/codex-check')
$config = "[mcp_servers.market_lab]`nurl = `"$origin/mcp`"`nbearer_token_env_var = `"LOCAL_MARKET_TEST_TOKEN`"`n"
[IO.File]::WriteAllText((Join-Path $homeDir 'config.toml'), $config, $utf8)
$p = [Diagnostics.Process]::new()
$p.StartInfo.FileName = (Get-Command codex -CommandType Application).Source
$p.StartInfo.Arguments = 'app-server --listen stdio://'
$p.StartInfo.UseShellExecute = $false
$p.StartInfo.CreateNoWindow = $true
$p.StartInfo.RedirectStandardInput = $true
$p.StartInfo.RedirectStandardOutput = $true
$p.StartInfo.StandardOutputEncoding = $utf8
$p.StartInfo.EnvironmentVariables['CODEX_HOME'] = $homeDir.FullName
$script:seq = 0
function Invoke-CodexRpc($method, $params) {
    $script:seq++
    $message = @{ method = $method; params = $params; id = $script:seq } | ConvertTo-Json -Compress -Depth 16
    $writer.WriteLine($message)
    while ($true) {
        $line = $p.StandardOutput.ReadLineAsync()
        if (!$line.Wait(25000) -or !$line.Result) { throw "No response to $method" }
        $reply = $line.Result | ConvertFrom-Json
        if ($null -ne $reply.method -or $reply.id -ne $script:seq) { continue }
        if ($reply.error) { throw $reply.error.message }
        return $reply.result
    }
}
function Invoke-MarketTool($tool, $arguments) {
    $result = Invoke-CodexRpc 'mcpServer/tool/call' @{ threadId = $threadId; server = 'market_lab'; tool = $tool; arguments = $arguments }
    if ($result.isError) { throw $result.content[0].text }
    return ($result.content[0].text | ConvertFrom-Json -DateKind String)
}
$scopes = if ($IncludeSaved) { @('read', 'purchase:write', 'purchase:confirm', 'search') } else { 'read' }
$body = @{name='Codex local test'; scopes=@($scopes); expiresInDays=1} | ConvertTo-Json -Compress
$issued = Invoke-RestMethod "$origin/api/agent-tokens" @web -Method Post -ContentType 'application/json' -Body $body
try {
    $p.StartInfo.EnvironmentVariables['LOCAL_MARKET_TEST_TOKEN'] = $issued.token
    $started = $p.Start()
    $writer = [IO.StreamWriter]::new($p.StandardInput.BaseStream, $utf8)
    $writer.AutoFlush = $true
    (Invoke-CodexRpc 'initialize' @{ clientInfo = @{name='market_check'; version='1.0.0'}; capabilities = @{experimentalApi=$true} }).userAgent
    $writer.WriteLine('{"method":"initialized"}')
    $threadId = (Invoke-CodexRpc 'thread/start' @{ ephemeral=$true; cwd=$homeDir.FullName; approvalPolicy='never'; sandbox='read-only' }).thread.id
    $status = Invoke-CodexRpc 'mcpServerStatus/list' @{threadId=$threadId; serverName='market_lab'}
    $status.data[0].tools.psobject.Properties.Name -join ', '
    if (!$status.data[0].tools.browse_listings) { throw 'Codex MCP registration failed' }
    foreach ($case in @(
        @{q='S23'; count=6}, @{q='S23 박스 포함'; count=3}, @{q='아이폰 배터리 90% 이상'; count=18},
        @{q='배터리 좋은 아이폰'; count=32}, @{q='필기용 태블릿'; count=48},
        @{q='상태 좋은 아이폰'; count=37}, @{q='256기가 이상 태블릿'; count=30}
    )) {
        $page = Invoke-MarketTool 'browse_listings' @{query=$case.q}
        "$($case.q) -> $($page.total) matches / $($page.listings.Count) shown"
        if ($page.total -ne $case.count -or $page.listings.Count -ne [Math]::Min($case.count, 6)) { throw 'Unexpected result' }
        if ($page.total -gt 6) {
            $next = Invoke-MarketTool 'browse_listings' @{query=$case.q; offset=$page.nextOffset}
            if ($next.listings.Count -ne 6 -or ($next.listings.id | Where-Object { $page.listings.id -contains $_ })) { throw 'Unexpected second page' }
        }
    }
    if (!$IncludeSaved) { return }
    $cases = @(
        @{q='갤럭시 S23 256GB 이상 48만원 이하 찾아줘'; expected='365000,380000,390000,450000,460000,480000'},
        @{q='아이폰15프로 256기가 이상 70만 원 이하 검색해줘'; expected='679000,690000'},
        @{q='모델 무관 태블릿 256GB 이상 36만원 이하 찾아줘'; expected='334000,340000,340000,350000'},
        @{q='Galaxy S24+ 512GB 61만원 이하 찾아줘'; expected='600000,610000'},
        @{q='갤탭 S9 FE 256기가 35만원 미만 찾아줘'; expected='340000'}
    )
    foreach ($case in $cases) {
        $draft = Invoke-MarketTool 'create_purchase_request_draft' @{naturalLanguageRequest=$case.q}
        $id = $draft.requestId
        $null = Invoke-MarketTool 'confirm_purchase_request' @{purchaseRequestId=$id; expectedUpdatedAt=$draft.purchaseRequest.updatedAt; userSearchRequest=$case.q}
        $result = Invoke-MarketTool 'search_listings' @{purchaseRequestId=$id; candidatesOnly=$true}
        $prices = ($result.results | ForEach-Object { $_.listing.priceKrw }) -join ','
        "$($case.q) -> $($result.summary.MATCH) / $($result.summary.total) [$prices]"
        if ($result.summary.total -lt 144 -or $prices -ne $case.expected) { throw "Unexpected prices, expected $($case.expected)" }
        if ($prices) {
            $first = $result.results[0]
            $latest = Invoke-MarketTool 'get_listing' @{listingId=$first.listingId}
            if ($latest.priceKrw -ne $first.listing.priceKrw -or $latest.isSample) { throw 'Listing changed' }
        }
    }
} finally {
    if ($started -and !$p.HasExited) { $p.StandardInput.Close(); if (!$p.WaitForExit(2000)) { $p.Kill() } }
    $p.Dispose()
    try { $null = Invoke-RestMethod "$origin/api/agent-tokens/$($issued.id)" @web -Method Delete }
    finally { $null = Invoke-RestMethod "$origin/web/logout" @web -Method Post -ContentType 'application/json' -Body '{}' }
}
