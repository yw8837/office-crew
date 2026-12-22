// Copyright (C) 2026 yw8837 and Office Crew contributors
// SPDX-License-Identifier: AGPL-3.0-only
// 윈도우 알림 영역(트레이) 아이콘: 앱 창을 닫아도 서버는 계속 돌므로, 다시 열고 끌 자리를 트레이에 둔다.
// 의존성 없이 윈도우에 기본으로 있는 PowerShell 과 .NET Windows Forms 의 NotifyIcon 을 숨은 창으로 띄운다.
// 아이콘 메뉴의 "열기"·"끄기"는 표준 출력의 한 줄(open·quit)로 실행기에 알린다.
// 끌 때는 실행기가 표준 입력에 exit 줄을 보내고(또는 입력을 닫고) 스크립트가 아이콘을 치운 뒤 나갈 때까지 잠깐 기다린다.
// PowerShell 은 Node 와 같은 작업 개체(job object)에 들어 있어 실행기가 먼저 끝나면 바로 죽고, 그러면 아이콘이 마우스를 올릴 때까지 남는다
import { spawn as nodeSpawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';

// 이름만 주면 현재 폴더부터 찾을 수 있으니 윈도우 폴더의 절대 경로로 띄운다
export const powershellPath = (env = process.env) => path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// 메뉴 글은 환경 변수로 base64 JSON 을 넘긴다: 스크립트 안에 글을 끼워 넣지 않으니 따옴표·특수 문자로 스크립트가 깨지지 않는다
export const TRAY_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
# 오류는 CLIXML 이 아니라 한 줄 글로 표준 오류에 쓴다(실행기 기록에 읽히게)
trap { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
# 메뉴 처리 중 예외가 나도 오류 대화 상자를 띄우지 않고 표준 오류에만 쓴다
[System.Windows.Forms.Application]::SetUnhandledExceptionMode([System.Windows.Forms.UnhandledExceptionMode]::CatchException)
[System.Windows.Forms.Application]::add_ThreadException({ param($s, $e) [Console]::Error.WriteLine($e.Exception.Message) })
$labels = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:OFFICE_CREW_TRAY_LABELS)) | ConvertFrom-Json
$parentId = [int]$env:OFFICE_CREW_TRAY_PARENT
function Send-Line([string]$line) { [Console]::Out.WriteLine($line); [Console]::Out.Flush() }
# 실행기 프로세스의 핸들을 처음에 잡아 둔다: 번호(PID)만 보면 끝난 뒤 다른 프로세스가 같은 번호를 받을 수 있다
try { $parent = [Diagnostics.Process]::GetProcessById($parentId) } catch { exit 0 }
try { $null = $parent.Handle } catch {}
if ($parent.HasExited) { exit 0 }
# 실행기가 보내는 exit 줄(또는 입력 닫힘)을 기다린다. [Console]::In.ReadLineAsync 는 .NET Framework 에서 동기로 막히니 스트림을 직접 감싼다
$stdin = New-Object System.IO.StreamReader([Console]::OpenStandardInput())
$read = $stdin.ReadLineAsync()

# 앱 아이콘(public/icon.svg)을 닮은 32x32 그림: 주황 둥근 네모 위에 흰 집
$bmp = New-Object System.Drawing.Bitmap 32, 32
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$rect = New-Object System.Drawing.Rectangle 1, 1, 30, 30
$brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, ([System.Drawing.Color]::FromArgb(255, 154, 90)), ([System.Drawing.Color]::FromArgb(226, 85, 59)), 45
$path = New-Object System.Drawing.Drawing2D.GraphicsPath
$d = 16
$path.AddArc(1, 1, $d, $d, 180, 90); $path.AddArc(31 - $d, 1, $d, $d, 270, 90)
$path.AddArc(31 - $d, 31 - $d, $d, $d, 0, 90); $path.AddArc(1, 31 - $d, $d, $d, 90, 90)
$path.CloseFigure()
$g.FillPath($brush, $path)
$pts = @((New-Object System.Drawing.PointF 16, 6), (New-Object System.Drawing.PointF 26, 11.5), (New-Object System.Drawing.PointF 26, 21.5), (New-Object System.Drawing.PointF 16, 27), (New-Object System.Drawing.PointF 6, 21.5), (New-Object System.Drawing.PointF 6, 11.5))
$g.FillPolygon([System.Drawing.Brushes]::White, $pts)
$g.Dispose()

$icon = New-Object System.Windows.Forms.NotifyIcon
$icon.Icon = [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
$icon.Text = $labels.tip
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$open = $menu.Items.Add($labels.open)
$open.Font = New-Object System.Drawing.Font $open.Font, ([System.Drawing.FontStyle]::Bold)
$open.add_Click({ Send-Line 'open' })
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
$quit = $menu.Items.Add($labels.quit)
$quit.add_Click({ Send-Line 'quit' })
$icon.ContextMenuStrip = $menu
$icon.add_MouseClick({ param($s, $e) if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) { Send-Line 'open' } })
$icon.Visible = $true

# 실행기가 끄라고 하거나(exit 줄·입력 닫힘) 실행기가 사라지면 아이콘을 치우고 나간다. 남겨 두면 마우스를 올릴 때까지 빈 아이콘이 보인다
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 250
$timer.add_Tick({
  if ($read.IsCompleted -or $parent.HasExited) {
    $timer.Stop(); $icon.Visible = $false; $icon.Dispose(); [System.Windows.Forms.Application]::Exit()
  }
})
$timer.Start()
Send-Line 'ready'
[System.Windows.Forms.Application]::Run()
$icon.Visible = $false
$icon.Dispose()
`;

// PowerShell -EncodedCommand 는 UTF-16LE 의 base64 를 받는다(실행 정책과 상관없이 돈다, 파일을 쓰지 않는다)
export const encodeScript = (script) => Buffer.from(script, 'utf16le').toString('base64');

// 트레이 아이콘을 띄운다. 윈도우가 아니면 아무것도 안 하고 null.
// labels: { tip, open, quit }, onOpen·onQuit: 메뉴를 눌렀을 때. spawn·closeTimeout 은 시험에서 바꾼다
// 돌려주는 값: { child, close() } — close 는 아이콘을 치우라고 알리고 PowerShell 이 끝나거나 closeTimeout 이 지나면 풀린다
export function startTray({ labels, onOpen, onQuit, onError = () => {}, platform = process.platform, spawn = nodeSpawn, parentPid = process.pid, closeTimeout = 1500 }) {
  if (platform !== 'win32') return null;
  const env = {
    ...process.env,
    OFFICE_CREW_TRAY_LABELS: Buffer.from(JSON.stringify(labels), 'utf8').toString('base64'),
    OFFICE_CREW_TRAY_PARENT: String(parentPid),
  };
  let child;
  try {
    child = spawn(powershellPath(), ['-NoProfile', '-NonInteractive', '-STA', '-WindowStyle', 'Hidden', '-EncodedCommand', encodeScript(TRAY_SCRIPT)], { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  } catch (e) { onError(e); return null; }
  let exited = false;
  let closing = false;
  const exitWaiters = [];
  let errTail = '';
  // 여러 바이트 글자가 조각 사이에서 잘리지 않게 글자 단위로 받는다
  child.stdout?.setEncoding?.('utf8');
  child.stderr?.setEncoding?.('utf8');
  child.stderr?.on('data', (d) => { errTail = (errTail + d).slice(-2000); });
  // 이미 끝난 PowerShell 에 쓰면 EPIPE 가 난다: 끄는 중이니 무시한다
  child.stdin?.on('error', () => {});
  child.on('error', (e) => { if (!closing) onError(e); });
  child.on('exit', (code) => {
    exited = true;
    exitWaiters.splice(0).forEach((f) => f());
    if (code && !closing) onError(new Error(errTail.trim().split(/\r?\n/).slice(-3).join(' ') || `exit ${code}`));
  });
  if (child.stdout) {
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      if (closing) return;
      const cmd = line.trim();
      if (cmd === 'open') onOpen?.();
      else if (cmd === 'quit') onQuit?.();
    });
  }
  const close = () => {
    closing = true;
    if (exited) return Promise.resolve();
    try { child.stdin?.write('exit\n'); child.stdin?.end(); } catch { /* 이미 닫힘 */ }
    return new Promise((resolve) => {
      const timer = setTimeout(() => { try { child.kill(); } catch { /* 이미 끝남 */ } resolve(); }, closeTimeout);
      exitWaiters.push(() => { clearTimeout(timer); resolve(); });
    });
  };
  return { child, close };
}
