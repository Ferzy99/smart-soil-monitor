// =====================================================================
//  SMART SOIL MONITOR - FILE KONFIGURASI
//
//  File ini AMAN diunggah ke GitHub karena TIDAK berisi token.
//  Auth Token Blynk hanya boleh diisi di Vercel > Settings >
//  Environment Variables (nama: BLYNK_AUTH_TOKEN).
//
//  Yang paling sering Anda ubah:
//    1. pin  -> alamat Virtual Pin Datastream Blynk (V0, V1, V2, ...)
//    2. blynk.server -> server regional akun Blynk Anda
//    3. calibration -> kalibrasi sensor kelembapan tanah
//    4. levels -> batas nilai untuk status/interpretasi sensor
//
//  Pin & server juga bisa diubah TANPA mengedit file ini, cukup lewat
//  Environment Variables Vercel: BLYNK_PIN_MQ135, BLYNK_PIN_SOIL,
//  BLYNK_SERVER. Nilai di Vercel akan didahulukan.
// =====================================================================

module.exports = {
  blynk: {
    // Pilih sesuai region yang tampil di URL console Blynk Anda:
    //   blynk.cloud (otomatis) | sgp1.blynk.cloud | blr1.blynk.cloud
    //   fra1.blynk.cloud | lon1.blynk.cloud | ny3.blynk.cloud
    server: process.env.BLYNK_SERVER || 'blynk.cloud',
    timeoutMs: 8000,
  },

  sensors: {
    // ------------------------------------------------------------ MQ-135
    mq135: {
      name: 'MQ-135',
      title: 'Kualitas udara',
      pin: process.env.BLYNK_PIN_MQ135 || 'V0', // <-- ubah sesuai Datastream Anda
      unit: 'ADC',                // ganti ke 'ppm' jika firmware Anda mengirim ppm
      decimals: 0,
      scale: { min: 0, max: 4095 }, // ADC 12-bit ESP32. Sesuaikan jika memakai ppm.
      chart: 'auto',              // 'auto' = sumbu Y menyesuaikan data, 'fixed' = tetap
      note:
        'Hasil MQ-135 memerlukan kalibrasi. Sensor perlu dipanaskan 24 sampai 48 jam ' +
        'pada pemakaian pertama dan dikalibrasi di udara bersih. Nilai ini adalah indikasi ' +
        'relatif, bukan pengukuran ppm yang akurat, dan sensor merespons banyak gas sekaligus.',
      // Batas nilai (naik). "max" = batas atas tiap level. Nilai awal di bawah
      // hanyalah contoh; ubah setelah sensor Anda dikalibrasi.
      levels: [
        { max: 1000, key: 'good', label: 'Udara baik',
          text: 'Pembacaan rendah, tidak ada indikasi gas pencemar yang menonjol.' },
        { max: 1800, key: 'info', label: 'Cukup',
          text: 'Pembacaan mulai naik. Pastikan ruangan memiliki sirkulasi udara.' },
        { max: 2800, key: 'warn', label: 'Kurang baik',
          text: 'Pembacaan tinggi. Buka ventilasi dan periksa sumber asap, amonia, atau bau menyengat.' },
        { max: null, key: 'bad', label: 'Buruk',
          text: 'Pembacaan sangat tinggi. Segera ventilasi ruangan dan cari sumber pencemar.' },
      ],
    },

    // ------------------------------------------------------ Soil Moisture
    soil: {
      name: 'Soil Moisture',
      title: 'Kelembapan tanah',
      pin: process.env.BLYNK_PIN_SOIL || 'V1', // <-- ubah sesuai Datastream Anda
      unit: '%',
      decimals: 0,
      scale: { min: 0, max: 100 },
      chart: 'fixed',
      // mode 'dryWet'  : firmware mengirim nilai ADC mentah, dikonversi ke persen.
      //                  dry = nilai ADC saat sensor di udara/tanah kering,
      //                  wet = nilai ADC saat sensor dicelup air.
      // mode 'direct'  : firmware sudah mengirim persen (0 sampai 100).
      calibration: { mode: 'dryWet', dry: 3200, wet: 1400 },
      note:
        'Persentase dihitung dari kalibrasi ADC (kering dan basah). Sesuaikan nilai ' +
        'dry dan wet di config.js agar cocok dengan sensor Anda.',
      levels: [
        { max: 30, key: 'warn', label: 'Kering',
          text: 'Tanah kering. Pertimbangkan untuk menyiram tanaman.' },
        { max: 60, key: 'good', label: 'Lembap (ideal)',
          text: 'Kelembapan berada pada kisaran yang cocok untuk kebanyakan tanaman.' },
        { max: 80, key: 'info', label: 'Basah',
          text: 'Tanah cukup basah. Tunda penyiraman berikutnya.' },
        { max: null, key: 'bad', label: 'Sangat basah',
          text: 'Tanah jenuh air. Periksa drainase agar akar tidak membusuk.' },
      ],
    },
  },
};
