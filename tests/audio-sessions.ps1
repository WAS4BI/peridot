# Lists Windows audio sessions owned by processes whose command line contains -Match.
# Used by shots.mjs to prove the test browser never opens a real audio output.
# -Tree also counts their child processes, and theirs (Firefox's content and audio processes don't
# carry the profile path on their command line).
param([string]$Match = "ms-playwright", [switch]$Tree)
$code = @'
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCo {}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
  int NotImpl1();
  [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
  [PreserveSig] int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
}
[Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionManager2 {
  int NotImpl1(); int NotImpl2();
  [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator SessionEnum);
}
[Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionEnumerator {
  [PreserveSig] int GetCount(out int SessionCount);
  [PreserveSig] int GetSession(int SessionCount, out IAudioSessionControl2 Session);
}
[Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionControl2 {
  [PreserveSig] int GetState(out int state);
  int NotImpl1(); int NotImpl2(); int NotImpl3(); int NotImpl4(); int NotImpl5(); int NotImpl6(); int NotImpl7(); int NotImpl8();
  [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
  [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
  [PreserveSig] int GetProcessId(out uint pid);
}
public static class AudioSessions {
  public static List<string> List() {
    var res = new List<string>();
    var en = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCo());
    IMMDevice dev; en.GetDefaultAudioEndpoint(0, 1, out dev);
    Guid iid = typeof(IAudioSessionManager2).GUID; object o;
    dev.Activate(ref iid, 23, IntPtr.Zero, out o);
    var mgr = (IAudioSessionManager2)o;
    IAudioSessionEnumerator se; mgr.GetSessionEnumerator(out se);
    int n; se.GetCount(out n);
    for (int i = 0; i < n; i++) {
      IAudioSessionControl2 s; se.GetSession(i, out s);
      uint pid; s.GetProcessId(out pid); int st; s.GetState(out st);
      res.Add(pid + ":" + st);
    }
    return res;
  }
}
'@
Add-Type -TypeDefinition $code
# Audio sessions (state 1 = active) owned by processes whose command line contains $Match.
$pw = @{}
$procs = Get-CimInstance Win32_Process
$procs | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($Match) } | ForEach-Object { $pw[[uint32]$_.ProcessId] = $true }
if ($Tree) {
  do {
    $n = $pw.Count
    $procs | Where-Object { $pw.ContainsKey([uint32]$_.ParentProcessId) } | ForEach-Object { $pw[[uint32]$_.ProcessId] = $true }
  } while ($pw.Count -ne $n)
}
$hits = [AudioSessions]::List() | Where-Object { $pw.ContainsKey([uint32]($_.Split(':')[0])) }
"$($pw.Count) processes, audio sessions: [$($hits -join ', ')]"
