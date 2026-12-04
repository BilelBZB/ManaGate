// Build with the local .NET Framework compiler. Only synthetic shell commands run here.
using System;
using System.IO;
using System.Linq;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using System.Threading;

class PipelineWindows {
    [DllImport("kernel32.dll")] static extern bool SetConsoleCtrlHandler(IntPtr routine,bool ignore);
    [DllImport("kernel32.dll")] static extern uint GetConsoleProcessList([Out] uint[] ids,uint length);
    [DllImport("kernel32.dll")] static extern bool GenerateConsoleCtrlEvent(uint kind,uint group);

    static string resultPath;
    static int Main(string[] args) {
        try{return Run(args);}catch(Exception e){if(resultPath!=null)File.AppendAllText(resultPath,"error\t"+e.Message+"\n");return 1;}
    }
    static int Run(string[] args) {
        if(args[0]=="--controller"){resultPath=Path.Combine(args[2],"results.tsv");return Interrupt(args[1],args[2]);}
        string binary=Path.GetFullPath(args[0]), dir=Path.Combine(Path.GetFullPath(args[1]),"console-"+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        var receipt=resultPath=Path.Combine(dir,"results.tsv");
        File.WriteAllText(receipt,"shell\tarm\tlauncherPeakBytes\tshellPeakBytes\n");
        Console.WriteLine(receipt);
        foreach (var shell in args.Length>2?new string[0]:new[]{"powershell","bash"}) {
            string cmd=shell=="powershell"? "[Console]::WriteLine([Diagnostics.Process]::GetCurrentProcess().PeakWorkingSet64); 'ok' | Out-Null" : "printf 'ok\\n' | cat";
            string exe=shell=="powershell" ? Path.Combine(Environment.SystemDirectory,"WindowsPowerShell","v1.0","powershell.exe") : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"Git","bin","bash.exe");
            if(!File.Exists(exe))continue;
            for(int i=0;i<5;i++) for(int j=0;j<2;j++) {
                bool wrapped=(i+j)%2==1;
                string prefix=wrapped?"reduce --shell "+shell+" -- ":shell=="powershell"?"-NoProfile -Command ":"-c ";
                var info=new ProcessStartInfo(wrapped?binary:exe, prefix+"\""+cmd+"\"") {WorkingDirectory=dir,RedirectStandardOutput=true,RedirectStandardError=true,UseShellExecute=false,CreateNoWindow=true};
                using(var p=Process.Start(info)){
                    var stdout=p.StandardOutput.ReadToEndAsync();var stderr=p.StandardError.ReadToEndAsync();
                    long peak=0;var timer=Stopwatch.StartNew();
                    while(!p.HasExited && timer.ElapsedMilliseconds<15000){
                        try{p.Refresh();peak=Math.Max(peak,p.PeakWorkingSet64);}catch(InvalidOperationException){}
                        Thread.Sleep(2);
                    }
                    if(!p.HasExited || p.ExitCode!=0 || stderr.Result.Length!=0 || peak==0) throw new Exception("Invalid memory sample");
                    var body=stdout.Result.Trim();
                    if(shell=="bash"&&body!="ok")throw new Exception("Unexpected Bash output");
                    File.AppendAllText(receipt,shell+"\t"+(wrapped?"mana":"direct")+"\t"+peak+"\t"+(shell=="powershell"?long.Parse(body).ToString():"NA")+"\n");
                }
            }
        }
        // A hidden, dedicated controller models a foreground terminal with Ctrl-C enabled.
        var controller=new ProcessStartInfo(Process.GetCurrentProcess().MainModule.FileName,
            "--controller \""+binary+"\" \""+dir+"\"") {UseShellExecute=true,WindowStyle=ProcessWindowStyle.Hidden};
        using(var p=Process.Start(controller)){
            if(!p.WaitForExit(30000)||p.ExitCode!=0)throw new Exception("See private console receipt");
        }
        return 0;
    }
    static int Interrupt(string binary,string dir) {
        var before=new uint[16];
        if(GetConsoleProcessList(before,16)!=1 || before[0]!=(uint)Process.GetCurrentProcess().Id)
            throw new Exception("Controller did not start in its own console");
        if(!SetConsoleCtrlHandler(IntPtr.Zero,false))throw new Exception("Foreground test console unavailable");
        var launch=new ProcessStartInfo(binary,"reduce --shell powershell -- \"[IO.File]::WriteAllText('ready',[string]$PID); Start-Sleep -Seconds 15 | Out-Null\""){
            UseShellExecute=false,CreateNoWindow=false,WorkingDirectory=dir};
        using(var target=Process.Start(launch)){
            string marker=Path.Combine(dir,"ready");var timer=Stopwatch.StartNew();
            while((!File.Exists(marker)||new FileInfo(marker).Length==0)&&!target.HasExited&&timer.ElapsedMilliseconds<8000)Thread.Sleep(10);
            uint child=uint.Parse(File.ReadAllText(marker));
            if(!SetConsoleCtrlHandler(IntPtr.Zero,true))throw new Exception("Private console unavailable, win32="+Marshal.GetLastWin32Error());
            var ids=new uint[16];uint count=GetConsoleProcessList(ids,16);
            if(count!=3||!ids.Contains((uint)target.Id)||!ids.Contains(child)||!ids.Contains((uint)Process.GetCurrentProcess().Id))throw new Exception("Private three-process console not confirmed, n="+count+", target="+ids.Contains((uint)target.Id)+", shell="+ids.Contains(child)+", tester="+ids.Contains((uint)Process.GetCurrentProcess().Id));
            if(!GenerateConsoleCtrlEvent(0,0)||!target.WaitForExit(6000)||target.ExitCode!=130)throw new Exception("Ctrl-C exit 130 not confirmed, exit="+(target.HasExited?target.ExitCode.ToString():"pending"));
            File.AppendAllText(resultPath,"Ctrl-C\t130\n");
        }
        return 0;
    }
}
