using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;
using System.Threading;
internal static class SeedLauncher {
 [STAThread] static void Main() {
 using(var gate=new Mutex(false,@"Local\AgroMaxSeedLauncher")){
 if(!gate.WaitOne(0)) return;
 try {
 var here=AppDomain.CurrentDomain.BaseDirectory;
 var root=Path.GetFullPath(Path.Combine(here,".."));
 var bundle=Path.Combine(here,"AgroMax-OS-Mapbox");
 var exe=Path.Combine(bundle,"AgroMax OS.exe");
 var info=new ProcessStartInfo(Path.Combine(bundle,@"workspace\node.exe"),"--import tsx scripts/check-postgres17.mjs");
 info.WorkingDirectory=root;
 info.UseShellExecute=false;
 info.CreateNoWindow=true;
 info.EnvironmentVariables["AGROMAX_SEED_EXE"]=exe;
 info.EnvironmentVariables["AGROMAX_SEED_DIRECT"]="1";
 var archive=Path.Combine(Path.GetTempPath(),"agromax-vision-e2e-ot36eX");
 if(Directory.Exists(archive)) info.EnvironmentVariables["AGROMAX_SEED_VISION_ARCHIVE"]=archive;
 using(var run=Process.Start(info)){
 run.WaitForExit();
 if(run.ExitCode!=0) MessageBox.Show("Örnek çalışma alanı açılamadı. Başka AgroMax penceresi açıksa kapatıp tekrar deneyin.","AgroMax OS");
 }
 }catch(Exception ex){MessageBox.Show(ex.Message,"AgroMax OS");}
 }
 }
}
