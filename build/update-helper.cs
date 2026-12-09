using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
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
    static void StartApplication(string app) {
        Process.Start(new ProcessStartInfo(app) {
            UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(app)
        });
    }
    [STAThread]
    static int Main() {
        string app = null;
        bool appExited = false;
        string ack = Env("FQ_UPDATE_ACK");
        try {
            Phase("started");
            int pid;
            if (!int.TryParse(Env("FQ_PARENT_PID"), out pid) || pid <= 0 ||
                !Regex.IsMatch(Env("FQ_UPDATE_HASH"), @"\A[a-f0-9]{64}\z") ||
                !Regex.IsMatch(Env("FQ_UPDATE_NONCE"), @"\A[a-f0-9-]{36}\z"))
                throw new InvalidOperationException("The update request is not valid.");
            app = RequireAbsolute(Env("FQ_APP_EXE"), @"\AFreequency\.exe\z");
            string setup = RequireAbsolute(Env("FQ_UPDATE_EXE"), @"\AFreequency-Setup-\d+\.\d+\.\d+-exp\.\d+-x64\.exe\z");
            ack = RequireAbsolute(ack, @"\Ahandoff\.ack\z");
            if (!String.Equals(Path.GetDirectoryName(ack), Path.GetDirectoryName(setup), StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("The verified update folder does not match.");
            Phase("arguments-ok");
            using (Process parent = Process.GetProcessById(pid)) {
                if (parent.HasExited) throw new InvalidOperationException("Freequency already closed.");
                File.WriteAllText(ack, Env("FQ_UPDATE_NONCE"), new UTF8Encoding(false));
                Phase("parent-found");
                if (!parent.WaitForExit(45000)) throw new TimeoutException("Freequency did not close in time. No update was installed.");
            }
            appExited = true;
            Phase("parent-exited");
            using (FileStream stream = File.OpenRead(setup))
            using (SHA256 sha = SHA256.Create()) {
                string actual = BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "");
                if (!String.Equals(actual, Env("FQ_UPDATE_HASH"), StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("The verified installer changed. No update was installed.");
                Phase("installer-verified");
                string location = Path.GetDirectoryName(app);
                using (Process installer = Process.Start(new ProcessStartInfo(setup, "--updated /S /currentuser --freequency-install-dir=\"" + location + "\"") {
                    WorkingDirectory = location, UseShellExecute = false
                })) {
                    if (!installer.WaitForExit(180000) || installer.ExitCode != 0) throw new InvalidOperationException("Freequency could not install this update.");
                }
            }
            Phase("installer-exited");
            StartApplication(app);
            try { File.Delete(setup); File.Delete(setup + ".provenance.json"); } catch (IOException) {}
            return 0;
        } catch (Exception error) {
            Phase("failed:" + error.GetType().Name);
            if (Env("FQ_UPDATE_PHASES").Length == 0) {
                MessageBox.Show(error.Message, "Freequency update");
                if (appExited && app != null && File.Exists(app)) {
                    try { StartApplication(app); } catch (Exception) {}
                }
            }
            return 1;
        } finally {
            try { if (ack.Length != 0) File.Delete(ack); } catch (Exception) {}
        }
    }
}
