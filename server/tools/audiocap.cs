// audiocap: cattura "ciò che senti" (WASAPI loopback) e scrive PCM grezzo su stdout.
// Prima riga su stderr: "FORMAT <f32le|s16le|s24le|s32le> <rate> <channels>"
// Riempie con silenzio quando Windows non sta riproducendo nulla, così ffmpeg non si blocca.
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumeratorCom { }

[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
}

[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
    int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
}

[ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioClient {
    int Initialize(int shareMode, int streamFlags, long bufferDuration, long periodicity, IntPtr format, IntPtr sessionGuid);
    int GetBufferSize(out uint frames);
    int GetStreamLatency(out long latency);
    int GetCurrentPadding(out uint padding);
    int IsFormatSupported(int shareMode, IntPtr format, out IntPtr closest);
    int GetMixFormat(out IntPtr format);
    int GetDevicePeriod(out long def, out long min);
    int Start();
    int Stop();
    int Reset();
    int SetEventHandle(IntPtr h);
    int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
}

[ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioCaptureClient {
    int GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong devPos, out ulong qpcPos);
    int ReleaseBuffer(uint frames);
    int GetNextPacketSize(out uint frames);
}

static class Program {
    static int Main() {
        try {
            var en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
            IMMDevice dev;
            Check(en.GetDefaultAudioEndpoint(0 /*eRender*/, 1 /*eMultimedia*/, out dev), "GetDefaultAudioEndpoint");
            Guid iidAc = typeof(IAudioClient).GUID;
            object o;
            Check(dev.Activate(ref iidAc, 23 /*CLSCTX_ALL*/, IntPtr.Zero, out o), "Activate");
            var ac = (IAudioClient)o;
            IntPtr fmtPtr;
            Check(ac.GetMixFormat(out fmtPtr), "GetMixFormat");
            ushort tag = (ushort)Marshal.ReadInt16(fmtPtr, 0);
            int channels = Marshal.ReadInt16(fmtPtr, 2);
            int rate = Marshal.ReadInt32(fmtPtr, 4);
            int blockAlign = Marshal.ReadInt16(fmtPtr, 12);
            int bits = Marshal.ReadInt16(fmtPtr, 14);
            bool isFloat = tag == 3;
            if (tag == 0xFFFE) {
                byte[] g = new byte[16];
                Marshal.Copy(new IntPtr(fmtPtr.ToInt64() + 24), g, 0, 16);
                isFloat = new Guid(g) == new Guid("00000003-0000-0010-8000-00aa00389b71");
            }
            string fmt = isFloat ? "f32le" : (bits == 16 ? "s16le" : bits == 24 ? "s24le" : "s32le");
            Console.Error.WriteLine("FORMAT " + fmt + " " + rate + " " + channels);
            Console.Error.Flush();

            Check(ac.Initialize(0 /*shared*/, 0x00020000 /*LOOPBACK*/, 2000000 /*200ms*/, 0, fmtPtr, IntPtr.Zero), "Initialize");
            Guid iidCc = typeof(IAudioCaptureClient).GUID;
            Check(ac.GetService(ref iidCc, out o), "GetService");
            var cc = (IAudioCaptureClient)o;
            Check(ac.Start(), "Start");

            Stream stdout = Console.OpenStandardOutput();
            byte[] buf = new byte[blockAlign * rate]; // 1 secondo
            byte[] zeros = new byte[blockAlign * rate];
            var sw = Stopwatch.StartNew();
            long written = 0;
            long lead = rate / 20; // 50 ms di margine prima di inserire silenzio

            while (true) {
                Thread.Sleep(5);
                uint packet;
                Check(cc.GetNextPacketSize(out packet), "GetNextPacketSize");
                while (packet > 0) {
                    IntPtr data; uint frames, flags; ulong dp, qp;
                    Check(cc.GetBuffer(out data, out frames, out flags, out dp, out qp), "GetBuffer");
                    int bytes = (int)frames * blockAlign;
                    if (bytes > buf.Length) buf = new byte[bytes];
                    if ((flags & 2) != 0) Array.Clear(buf, 0, bytes); else Marshal.Copy(data, buf, 0, bytes);
                    cc.ReleaseBuffer(frames);
                    stdout.Write(buf, 0, bytes);
                    written += frames;
                    Check(cc.GetNextPacketSize(out packet), "GetNextPacketSize");
                }
                long expected = (long)(sw.Elapsed.TotalSeconds * rate);
                if (written + lead < expected) {
                    long missing = expected - written;
                    while (missing > 0) {
                        int n = (int)Math.Min(missing, rate);
                        stdout.Write(zeros, 0, n * blockAlign);
                        missing -= n; written += n;
                    }
                }
                stdout.Flush();
            }
        } catch (IOException) {
            return 0; // pipe chiusa: ffmpeg terminato
        } catch (Exception e) {
            Console.Error.WriteLine("ERROR " + e.Message);
            return 1;
        }
    }

    static void Check(int hr, string what) {
        if (hr != 0) throw new Exception(what + " failed 0x" + hr.ToString("X8"));
    }
}
