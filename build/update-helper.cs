using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

internal static class FreequencyUpdate {
    static string Env(string key) { return Environment.GetEnvironmentVariable(key) ?? ""; }
    static void Phase(string name) {
        string file = Env("FQ_UPDATE_PHASES");
        if (file.Length != 0) File.AppendAllText(file, name + Environment.NewLine);
    }
    static string RequireAbsolute(string input, string name) {
        if (!Path.IsPathRooted(input) || input.IndexOf('"') >= 0)
            throw new InvalidOperationException("The update path is not valid.");
        string file = Path.GetFullPath(input);
        if (!Regex.IsMatch(Path.GetFileName(file), name, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))
            throw new InvalidOperationException("The update filename is not valid.");
        return file;
    }
    static Process StartApplication(string app, string ready = null, string nonce = null) {
        ProcessStartInfo start = new ProcessStartInfo(app) {
            UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(app)
        };
        start.EnvironmentVariables.Remove("FQ_APP_READY");
        start.EnvironmentVariables.Remove("FQ_APP_READY_NONCE");
        if (ready != null) {
            start.EnvironmentVariables["FQ_APP_READY"] = ready;
            start.EnvironmentVariables["FQ_APP_READY_NONCE"] = nonce;
        }
        return Process.Start(start);
    }
    static void SafeDelete(string file) {
        if (file == null) return;
        try { File.Delete(file); } catch (IOException) {} catch (UnauthorizedAccessException) {}
    }
    static string Hash(Stream stream) {
        using (SHA256 sha = SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "");
    }
    static void RequireNotLink(string path) {
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new InvalidOperationException("The installation contains a linked application file.");
    }
    [STAThread]
    static int Main() {
        string app = null, staging = null, backup = null, destination = null, failed = null;
        Process restarted = null;
        bool appExited = false, replaced = false;
        string ack = Env("FQ_UPDATE_ACK");
        try {
            Phase("started");
            int pid;
            string nonce = Env("FQ_UPDATE_NONCE"), digest = Env("FQ_UPDATE_HASH");
            if (!int.TryParse(Env("FQ_PARENT_PID"), out pid) || pid <= 0 ||
                !Regex.IsMatch(digest, @"\A[a-f0-9]{64}\z") || !Regex.IsMatch(nonce, @"\A[a-f0-9-]{36}\z"))
                throw new InvalidOperationException("The update request is not valid.");
            app = RequireAbsolute(Env("FQ_APP_EXE"), @"\AFreequency\.exe\z");
            string payload = RequireAbsolute(Env("FQ_UPDATE_EXE"), @"\AFreequency-App-\d+\.\d+\.\d+-exp\.\d+-electron\d+\.\d+\.\d+-x64\.asar\z");
            ack = RequireAbsolute(ack, @"\Ahandoff\.ack\z");
            string work = Path.GetDirectoryName(ack);
            if (!String.Equals(work, Path.GetDirectoryName(payload), StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("The verified update folder does not match.");
            Phase("arguments-ok");
            using (Process parent = Process.GetProcessById(pid)) {
                if (parent.HasExited) throw new InvalidOperationException("Freequency already closed.");
                File.WriteAllText(ack, nonce, new UTF8Encoding(false));
                Phase("parent-found");
                if (!parent.WaitForExit(45000)) throw new TimeoutException("Freequency did not close in time. No update was installed.");
            }
            appExited = true;
            Phase("parent-exited");
            using (FileStream input = File.OpenRead(payload)) {
                if (!String.Equals(Hash(input), digest, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("The verified update changed. No update was installed.");
                string resources = Path.Combine(Path.GetDirectoryName(app), "resources");
                destination = Path.Combine(resources, "app.asar");
                RequireNotLink(app);
                RequireNotLink(resources);
                RequireNotLink(destination);
                staging = Path.Combine(resources, "app.asar-incoming-" + nonce);
                backup = Path.Combine(resources, "app.asar-previous-" + nonce);
                failed = Path.Combine(resources, "app.asar-failed-" + nonce);
                input.Position = 0;
                using (FileStream staged = new FileStream(staging, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None)) {
                    input.CopyTo(staged);
                    staged.Flush(true);
                    staged.Position = 0;
                    if (!String.Equals(Hash(staged), digest, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidOperationException("The copied update did not match its verified hash.");
                }
            }
            Phase("archive-verified");
            File.Replace(staging, destination, backup);
            replaced = true;
            Phase("archive-swapped");
            string ready = Path.Combine(work, "launch-ready");
            restarted = StartApplication(app, ready, nonce);
            Stopwatch watch = Stopwatch.StartNew();
            while (watch.ElapsedMilliseconds < 30000) {
                if (File.Exists(ready) && File.ReadAllText(ready) == nonce) {
                    Phase("new-version-ready");
                    SafeDelete(backup);
                    SafeDelete(ready);
                    SafeDelete(payload);
                    SafeDelete(payload + ".provenance.json");
                    return 0;
                }
                if (restarted.HasExited) throw new InvalidOperationException("The updated app did not start. Freequency will restore the previous version.");
                Thread.Sleep(100);
            }
            throw new TimeoutException("Freequency has not confirmed startup. The previous application has been kept as a backup.");
        } catch (Exception error) {
            Phase("failed:" + error.GetType().Name);
            bool canRestart = restarted == null || restarted.HasExited;
            if (replaced && canRestart) {
                try { File.Replace(backup, destination, failed); SafeDelete(failed); Phase("previous-version-restored"); }
                catch (Exception) { canRestart = false; Phase("rollback-failed"); }
            }
            if (Env("FQ_UPDATE_PHASES").Length == 0) {
                MessageBox.Show(error.Message, "Freequency update");
                if (appExited && canRestart && app != null && File.Exists(app)) {
                    try { using (Process previous = StartApplication(app)) {} } catch (Exception) {}
                }
            }
            return 1;
        } finally {
            if (restarted != null) restarted.Dispose();
            SafeDelete(staging);
            SafeDelete(ack);
        }
    }
}
