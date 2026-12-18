# SMART SOIL MONITOR

Dashboard PWA untuk memantau **Soil Moisture** dan **MQ-135** dari ESP32 melalui **Blynk IoT**.
Frontend statis + backend **Vercel Functions**. Gratis, tanpa database, tanpa login pengunjung.

- Auth Token Blynk **hanya** ada di Environment Variables Vercel. Tidak pernah dikirim ke browser.
- Pengunjung cukup membuka satu link website. Data diperbarui otomatis tiap 10 detik.
- Bisa dipasang di layar utama HP (PWA), punya mode offline, dan tema terang/gelap.

## Struktur proyek

```
smart-soil-monitor/
├── api/
│   ├── sensors.js        <- backend: membaca Blynk (token dari env var)
│   └── health.js         <- cek konfigurasi (tidak menampilkan token)
├── public/               <- frontend (halaman yang dilihat pengunjung)
│   ├── index.html
│   ├── offline.html
│   ├── manifest.json
│   ├── sw.js             <- service worker
│   ├── css/style.css
│   ├── js/app.js, theme.js, offline.js
│   └── icons/            <- ikon aplikasi (192, 512, maskable, apple)
├── config.js             <- *** Virtual Pin, kalibrasi, batas status ***
├── vercel.json
├── package.json
├── .env.example          <- contoh nama variabel (bukan token asli)
└── .gitignore
```

---

## Langkah 0: Siapkan data dari Blynk

1. Buka Blynk Console, masuk ke **Developer Zone > My Templates > (template Anda) > Datastreams**.
   Catat **Virtual Pin** untuk MQ-135 dan Soil Moisture (misalnya `V0` dan `V1`).
   Tipe data sebaiknya **Integer** atau **Double**.
2. Buka **Devices > (perangkat Anda) > Device Info** dan salin **Auth Token**.
3. Lihat alamat console Anda. Jika berbentuk `sgp1.blynk.cloud`, region Anda adalah `sgp1`
   (lainnya: `blr1`, `fra1`, `lon1`, `ny3`). Catat server ini.

Firmware ESP32 harus mengirim nilai ke pin tersebut, contoh:

```cpp
Blynk.virtualWrite(V0, analogRead(34));  // MQ-135
Blynk.virtualWrite(V1, analogRead(35));  // Soil Moisture (ADC mentah 0-4095)
```

## Langkah 1: Unggah ke GitHub (tanpa CMD)

1. Ekstrak berkas ZIP proyek ini di komputer Anda.
2. Buka <https://github.com/new>, beri nama repository (mis. `smart-soil-monitor`), pilih **Private** atau **Public**, klik **Create repository**.
3. Pada halaman repository kosong, klik **uploading an existing file**.
4. **Seret seluruh isi folder** `smart-soil-monitor` (folder `api`, `public`, serta berkas `config.js`, `vercel.json`, `package.json`, `README.md`, dan lainnya) ke kotak unggah.
   Pastikan struktur folder tetap sama seperti di atas.
5. Klik **Commit changes**.

> Berkas tersembunyi seperti `.gitignore` dan `.env.example` bersifat opsional. Jika tidak ikut terunggah, aplikasi tetap berjalan.

## Langkah 2: Terbitkan lewat Vercel

1. Masuk ke <https://vercel.com> dengan akun GitHub Anda.
2. Klik **Add New > Project**, pilih repository `smart-soil-monitor`, klik **Import**.
3. Pada **Framework Preset** pilih **Other**. Biarkan Build Command dan Output Directory kosong (sudah diatur oleh `vercel.json`).
4. Buka bagian **Environment Variables**, tambahkan:

   | Name | Value | Wajib |
   |---|---|---|
   | `BLYNK_AUTH_TOKEN` | Auth Token dari Blynk | Ya |
   | `BLYNK_SERVER` | mis. `sgp1.blynk.cloud` (default `blynk.cloud`) | Tidak |
   | `BLYNK_PIN_MQ135` | mis. `V0` | Tidak |
   | `BLYNK_PIN_SOIL` | mis. `V1` | Tidak |

5. Klik **Deploy**. Setelah selesai, Vercel memberi link seperti `https://smart-soil-monitor.vercel.app`.
   Link inilah yang dibagikan ke publik.

**Uji cepat:** buka `https://LINK-ANDA/api/health`. Hasil `"tokenConfigured": true` berarti token terbaca.
Lalu buka `https://LINK-ANDA/api/sensors` untuk melihat data sensor (JSON, tanpa token).

> Mengubah Environment Variables? Buka **Deployments**, pada deployment terbaru klik tiga titik, pilih **Redeploy**.

## Mengubah Virtual Pin dan pengaturan lain

Ada dua cara, pilih yang termudah:

- **Lewat Vercel:** ubah `BLYNK_PIN_MQ135` / `BLYNK_PIN_SOIL` di Environment Variables, lalu Redeploy.
- **Lewat GitHub:** buka `config.js` di repository, klik ikon pensil (Edit), ubah nilai `pin`, klik **Commit changes**. Vercel akan otomatis menerbitkan ulang.

Isi `config.js` yang biasa disesuaikan:

| Bagian | Fungsi |
|---|---|
| `sensors.mq135.pin`, `sensors.soil.pin` | Alamat Virtual Pin Datastream |
| `sensors.soil.calibration` | `dry` = nilai ADC sensor kering, `wet` = nilai ADC saat dicelup air. Gunakan `mode: 'direct'` bila firmware sudah mengirim persen |
| `sensors.*.levels` | Batas nilai dan teks interpretasi tiap status |
| `sensors.mq135.unit` dan `scale` | Ganti ke `ppm` dan skalanya bila firmware mengirim ppm |

## Memasang di HP

- **Android (Chrome):** buka link, ketuk tombol **Pasang aplikasi** di pojok atas, atau menu titik tiga > **Instal aplikasi**.
- **iPhone (Safari):** ketuk **Bagikan** > **Tambah ke Layar Utama**.

## Cara kerja singkat

```
Browser --/api/sensors--> Vercel Function --(token dari env)--> Blynk HTTP API
```

- Backend memanggil `https://<server>/external/api/get` untuk tiap pin dan `isHardwareConnected` untuk status ESP32.
- Respons di-cache CDN Vercel sekitar 5 detik, sehingga banyak pengunjung tidak menghabiskan kuota Blynk.
- Status ESP32 dan koneksi Blynk ditampilkan terpisah. Jika Blynk tidak dapat dihubungi, muncul banner peringatan dan data terakhir tetap ditampilkan.
- **Waktu pembaruan terakhir** adalah waktu dashboard berhasil membaca Blynk. Blynk HTTP API sederhana tidak memberi cap waktu per pin.

## Catatan penting

- **Riwayat grafik** disimpan di browser pengunjung (localStorage, maksimal 6 jam) karena proyek ini sengaja tanpa database. Grafik terisi sejak dashboard dibuka di perangkat itu. Jika kelak butuh riwayat permanen, tambahkan penyimpanan seperti Upstash Redis (ada paket gratis).
- **Dashboard bersifat publik:** siapa pun dengan link dapat melihat data sensor, tetapi tidak dapat melihat token atau mengubah apa pun di Blynk (hanya pembacaan).
- Jika token pernah bocor, buat token baru di Blynk, perbarui di Vercel, lalu Redeploy.
- **MQ-135 wajib dikalibrasi.** Sensor perlu pemanasan 24 sampai 48 jam pada pemakaian pertama. Nilai default pada `levels` hanya contoh. Dashboard menampilkan catatan ini di kartu sensor.
- **Mode offline:** saat HP tidak punya internet, aplikasi tetap terbuka menampilkan data terakhir dengan banner "offline". Jika aplikasi belum pernah dibuka sebelumnya, ditampilkan halaman `offline.html`.
- Setelah mengubah berkas di `public/`, naikkan `VERSION` di `public/sw.js` bila Anda menambah berkas baru ke `PRECACHE`.

## Pemecahan masalah

| Gejala | Penyebab dan solusi |
|---|---|
| Banner "Dashboard belum dikonfigurasi" | `BLYNK_AUTH_TOKEN` belum diisi atau belum Redeploy |
| Banner "Dashboard belum terhubung ke Blynk" | Token salah. Salin ulang dari Device Info |
| Banner "Koneksi ke Blynk terputus" | Server Blynk tidak terjangkau. Pastikan `BLYNK_SERVER` sesuai region akun Anda |
| "Blynk menolak permintaan" atau "Pembacaan gagal" | Virtual Pin salah atau Datastream tidak ada. Periksa `config.js` |
| ESP32 tampil Offline | Perangkat tidak terhubung ke Blynk. Nilai yang tampil adalah data terakhir |
| Nilai tanah selalu 0% atau 100% | Sesuaikan `calibration.dry` dan `calibration.wet` di `config.js` |
| Tampilan tidak berubah setelah deploy | Tutup lalu buka ulang aplikasi (service worker memuat versi baru) |
