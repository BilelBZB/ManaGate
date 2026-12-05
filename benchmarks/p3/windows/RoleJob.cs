using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.ComponentModel;
using System.Threading;
using System.Threading.Tasks;
using System.IO;
using System.Text;
using Microsoft.Win32.SafeHandles;

namespace Mana.P3 {
  // A fixed worker blocks on stdin until its process has joined the job.
  // Descendants inherit the job. No breakaway flag or network privileges are granted.
  public static class RoleJob {
    [StructLayout(LayoutKind.Sequential)] struct BasicLimits {
      public long ProcessTime, JobTime; public uint Flags;
      public UIntPtr MinWorking, MaxWorking; public uint ActiveLimit;
      public UIntPtr Affinity; public uint Priority, Scheduling;
    }
    [StructLayout(LayoutKind.Sequential)] struct Limits {
      public BasicLimits Basic; public ulong R1,R2,R3,R4,R5,R6;
      public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }
    [StructLayout(LayoutKind.Sequential)] struct Accounting {
      public long User, Kernel, PeriodUser, PeriodKernel;
      public uint PageFaults, TotalProcesses, ActiveProcesses, Terminated;
    }
    [DllImport("kernel32", SetLastError=true, CharSet=CharSet.Unicode)]
    static extern SafeFileHandle CreateJobObject(IntPtr attributes,string name);
    [DllImport("kernel32", SetLastError=true)] static extern bool SetInformationJobObject(SafeFileHandle h,int c,ref Limits x,uint size);
    [DllImport("kernel32", SetLastError=true)] static extern bool AssignProcessToJobObject(SafeFileHandle h,IntPtr process);
    [DllImport("kernel32", SetLastError=true)] static extern bool QueryInformationJobObject(SafeFileHandle h,int c,out Accounting a,uint size,IntPtr returned);
    [DllImport("kernel32", SetLastError=true)] static extern bool TerminateJobObject(SafeFileHandle h,uint code);
    static void Check(bool ok){if(!ok)throw new Win32Exception(Marshal.GetLastWin32Error());}
    static Accounting Stats(SafeFileHandle job) {
      Accounting info; Check(QueryInformationJobObject(job,1,out info,(uint)Marshal.SizeOf(typeof(Accounting)),IntPtr.Zero));return info;
    }
    static async Task<string> Drain(StreamReader reader,int capacity) {
      var text=new StringBuilder();var chunk=new char[4096];int n;
      while((n=await reader.ReadAsync(chunk,0,chunk.Length).ConfigureAwait(false))>0){
        if(text.Length+n>capacity)throw new InvalidDataException("Worker output limit reached");
        text.Append(chunk,0,n);
      }
      return text.ToString();
    }
    public sealed class Result { public string Output; public int Exit; public uint Processes; }
    public static Result Run(ProcessStartInfo start,string ticket,int seconds) {
      using(var job=CreateJobObject(IntPtr.Zero,null)) {
        Check(!job.IsInvalid);
        var limits=new Limits();limits.Basic.Flags=0x2000;
        Check(SetInformationJobObject(job,9,ref limits,(uint)Marshal.SizeOf(typeof(Limits))));
        using(var p=Process.Start(start)){
          try {Check(AssignProcessToJobObject(job,p.Handle));} catch {p.StandardInput.Close();p.WaitForExit(3000);if(!p.HasExited)p.Kill();throw;}
          var output=Drain(p.StandardOutput,16*1024*1024);var errors=Drain(p.StandardError,128*1024);
          try {
            p.StandardInput.WriteLine(ticket);p.StandardInput.Close();
            var watch=Stopwatch.StartNew();
            while(Stats(job).ActiveProcesses!=0){
              if(output.IsFaulted||errors.IsFaulted)throw new InvalidDataException("Worker stream failed");
              if(watch.Elapsed.TotalSeconds>=seconds)throw new TimeoutException("Role job deadline");
              Thread.Sleep(50);
            }
            p.WaitForExit();errors.GetAwaiter().GetResult();
            return new Result{Output=output.GetAwaiter().GetResult(),Exit=p.ExitCode,Processes=Stats(job).TotalProcesses};
          } catch {
            Check(TerminateJobObject(job,124));
            var drain=Stopwatch.StartNew();
            while(Stats(job).ActiveProcesses!=0 && drain.ElapsedMilliseconds<10000)Thread.Sleep(50);
            if(Stats(job).ActiveProcesses!=0)throw new InvalidOperationException("Role job still active");
            throw;
          }
        }
      }
    }
  }
}
