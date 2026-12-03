const express = require('express');
const session = require('express-session');

const app = express();
const PORT = 3000;

app.set('view engine', 'ejs');
app.use(express.urlencoded({ extended: true }));
app.use(session({
    secret: 'dompet-mahasiswa-pro-secret-2026',
    resave: false,
    saveUninitialized: true
}));

// ====================================================
// DATA PENYIMPANAN SEMENTARA (MULAI DARI 0 / KOSONG)
// ====================================================
const registeredUsers = [
    { id: 1, nama: 'Mahasiswa Demo', username: 'mahasiswa', password: '123' }
];

function createEmptyWorkspace() {
    return {
        budgetLimit: 1000000,
        wallets: [
            { id: 1, nama: 'Tunai / Cash', tipe: 'Tunai', warna: '#10b981' },
            { id: 2, nama: 'Rekening Bank', tipe: 'Bank', warna: '#3b82f6' },
            { id: 3, nama: 'E-Wallet', tipe: 'E-Wallet', warna: '#8b5cf6' }
        ],
        transactions: [],
        savingsGoals: [],
        bills: [],
        debts: []
    };
}

const userDataStore = {
    mahasiswa: createEmptyWorkspace()
};

function getActiveData(req) {
    if (!req.session.auth) return null;
    if (req.session.auth.isGuest) {
        if (!req.session.guestData) {
            req.session.guestData = createEmptyWorkspace();
        }
        return req.session.guestData;
    }
    const uname = req.session.auth.username;
    if (!userDataStore[uname]) {
        userDataStore[uname] = createEmptyWorkspace();
    }
    return userDataStore[uname];
}

// ====================================================
// ROUTE AUTENTIKASI & MIGRASI DATA GUEST
// ====================================================
app.get('/auth', (req, res) => {
    if (req.session.auth && req.query.upgrade !== '1') return res.redirect('/');
    res.render('auth', {
        error: req.query.error || null,
        success: req.query.success || null,
        mode: req.query.mode || 'login',
        hasGuestData: Boolean(req.session.auth && req.session.auth.isGuest && req.session.guestData)
    });
});

app.post('/login', (req, res) => {
    const { username, password } = req.body;
    const found = registeredUsers.find(u => u.username === username.trim().toLowerCase() && u.password === password);
    if (!found) {
        return res.redirect('/auth?error=Username atau password salah');
    }
    delete req.session.guestData;
    req.session.auth = { id: found.id, isGuest: false, nama: found.nama, username: found.username };
    res.redirect('/?toast=' + encodeURIComponent('Selamat datang, ' + found.nama));
});

app.post('/register', (req, res) => {
    const { nama, username, password, migrate_guest } = req.body;
    const cleanUser = username.trim().toLowerCase();
    if (registeredUsers.some(u => u.username === cleanUser)) {
        return res.redirect('/auth?mode=register&error=Username sudah digunakan, pilih yang lain');
    }
    const newUser = { id: Date.now(), nama: nama.trim(), username: cleanUser, password };
    registeredUsers.push(newUser);

    if (migrate_guest === 'yes' && req.session.guestData) {
        userDataStore[cleanUser] = JSON.parse(JSON.stringify(req.session.guestData));
        delete req.session.guestData;
        req.session.auth = { id: newUser.id, isGuest: false, nama: newUser.nama, username: newUser.username };
        return res.redirect('/?toast=' + encodeURIComponent('Akun dibuat & data Guest berhasil dipindahkan!'));
    }

    userDataStore[cleanUser] = createEmptyWorkspace();
    res.redirect('/auth?success=' + encodeURIComponent('Akun berhasil dibuat! Silakan masuk.'));
});

app.get('/guest', (req, res) => {
    req.session.auth = { id: 0, isGuest: true, nama: 'Tamu (Guest)', username: 'guest' };
    req.session.guestData = createEmptyWorkspace();
    res.redirect('/?toast=' + encodeURIComponent('Mode Guest aktif — semua saldo dimulai dari Rp 0'));
});

app.get('/logout', (req, res) => {
    req.session.destroy(() => {
        res.redirect('/auth?success=' + encodeURIComponent('Berhasil keluar. Sesi sementara telah dibersihkan.'));
    });
});

// ====================================================
// ROUTE UTAMA DASHBOARD
// ====================================================
app.get('/', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    const hariIni = new Date().toLocaleDateString('en-CA');
    const bulanIni = hariIni.slice(0, 7);
    const selectedMonth = req.query.bulan || bulanIni;
    const activeTab = req.query.tab || 'ringkasan';

    // Hitung saldo bebas masing-masing dompet dari seluruh transaksi
    const walletBalances = {};
    data.wallets.forEach(w => { walletBalances[w.id] = 0; });

    data.transactions.forEach(t => {
        if (t.jenis === 'Pemasukan') {
            walletBalances[t.walletId] = (walletBalances[t.walletId] || 0) + t.nominal;
        } else if (t.jenis === 'Pengeluaran') {
            walletBalances[t.walletId] = (walletBalances[t.walletId] || 0) - t.nominal;
        } else if (t.jenis === 'Transfer') {
            walletBalances[t.walletId] = (walletBalances[t.walletId] || 0) - t.nominal;
            if (t.toWalletId) {
                walletBalances[t.toWalletId] = (walletBalances[t.toWalletId] || 0) + t.nominal;
            }
        } else if (t.jenis === 'Tabungan Masuk') {
            // Uang dipindahkan dari dompet terpilih ke celengan Target Nabung
            walletBalances[t.walletId] = (walletBalances[t.walletId] || 0) - t.nominal;
        } else if (t.jenis === 'Tabungan Keluar') {
            // Uang ditarik kembali dari celengan Target Nabung ke dompet terpilih
            walletBalances[t.walletId] = (walletBalances[t.walletId] || 0) + t.nominal;
        }
    });

    const sisaSaldoBebas = Object.values(walletBalances).reduce((a, b) => a + b, 0);
    const totalTabunganAktif = data.savingsGoals
        .filter(g => g.status === 'Aktif')
        .reduce((sum, g) => sum + g.terkumpul, 0);

    // Filter transaksi berdasarkan bulan terpilih
    const filteredTx = data.transactions
        .filter(t => t.tanggal.startsWith(selectedMonth))
        .sort((a, b) => b.tanggal.localeCompare(a.tanggal) || b.id - a.id);

    let masukBulanIni = 0;
    let keluarBulanIni = 0;
    const kategoriMap = {};

    filteredTx.forEach(t => {
        if (t.jenis === 'Pemasukan') masukBulanIni += t.nominal;
        if (t.jenis === 'Pengeluaran') {
            keluarBulanIni += t.nominal;
            kategoriMap[t.kategori] = (kategoriMap[t.kategori] || 0) + t.nominal;
        }
    });

    // Perbandingan dengan Bulan Sebelumnya
    const [selY, selM] = selectedMonth.split('-').map(Number);
    const prevObj = new Date(selY, selM - 2, 1);
    const prevMonthStr = `${prevObj.getFullYear()}-${String(prevObj.getMonth() + 1).padStart(2, '0')}`;
    const keluarBulanLalu = data.transactions
        .filter(t => t.tanggal.startsWith(prevMonthStr) && t.jenis === 'Pengeluaran')
        .reduce((s, t) => s + t.nominal, 0);

    let momInsight = 'Belum ada data pengeluaran bulan lalu sebagai pembanding.';
    if (keluarBulanLalu > 0) {
        const diffPct = Math.round(((keluarBulanIni - keluarBulanLalu) / keluarBulanLalu) * 100);
        if (diffPct < 0) {
            momInsight = `Pengeluaran bulan ini ${Math.abs(diffPct)}% lebih hemat dibanding bulan lalu.`;
        } else if (diffPct > 0) {
            momInsight = `Pengeluaran bulan ini naik ${diffPct}% dibanding bulan lalu.`;
        } else {
            momInsight = 'Pengeluaran bulan ini sama persis dengan bulan lalu.';
        }
    }

    const monthSet = new Set([bulanIni, selectedMonth]);
    data.transactions.forEach(t => monthSet.add(t.tanggal.slice(0, 7)));
    const availableMonths = Array.from(monthSet).sort().reverse();

    const unpaidBillsCount = data.bills.filter(b => b.status !== 'Lunas').length;
    const unpaidDebtsCount = data.debts.filter(d => d.status !== 'Lunas').length;

    res.render('index', {
        user: req.session.auth,
        wallets: data.wallets,
        walletBalances,
        totalTabunganAktif,
        sisaSaldoBebas,
        transactions: filteredTx,
        masukBulanIni,
        keluarBulanIni,
        budgetLimit: data.budgetLimit,
        kategoriMap,
        momInsight,
        savingsGoals: data.savingsGoals,
        bills: data.bills,
        debts: data.debts,
        unpaidBillsCount,
        unpaidDebtsCount,
        selectedMonth,
        availableMonths,
        hariIni,
        activeTab,
        toast: req.query.toast || null
    });
});

// ====================================================
// UBAH / SESUAIKAN SALDO DOMPET LANGSUNG
// ====================================================
app.post('/dompet/sesuaikan', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    const walletId = parseInt(req.body.walletId, 10) || 1;
    const targetSaldo = Math.max(0, parseInt(req.body.saldo_baru, 10) || 0);
    const walletObj = data.wallets.find(w => w.id === walletId);

    let saldoSaatIni = 0;
    data.transactions.forEach(t => {
        if (t.jenis === 'Pemasukan' && t.walletId === walletId) saldoSaatIni += t.nominal;
        if (t.jenis === 'Pengeluaran' && t.walletId === walletId) saldoSaatIni -= t.nominal;
        if (t.jenis === 'Tabungan Masuk' && t.walletId === walletId) saldoSaatIni -= t.nominal;
        if (t.jenis === 'Tabungan Keluar' && t.walletId === walletId) saldoSaatIni += t.nominal;
        if (t.jenis === 'Transfer') {
            if (t.walletId === walletId) saldoSaatIni -= t.nominal;
            if (t.toWalletId === walletId) saldoSaatIni += t.nominal;
        }
    });

    const selisih = targetSaldo - saldoSaatIni;
    if (selisih !== 0) {
        data.transactions.push({
            id: Date.now(),
            tanggal: new Date().toLocaleDateString('en-CA'),
            keterangan: `Penyesuaian Saldo (${walletObj ? walletObj.nama : 'Dompet'})`,
            kategori: 'Penyesuaian Saldo',
            jenis: selisih > 0 ? 'Pemasukan' : 'Pengeluaran',
            walletId,
            toWalletId: null,
            nominal: Math.abs(selisih)
        });
    }

    res.redirect('/?tab=ringkasan&toast=' + encodeURIComponent('Saldo dompet berhasil disesuaikan'));
});

// ====================================================
// CRUD TRANSAKSI & TRANSFER DOMPET
// ====================================================
app.post('/transaksi/tambah', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    const { tanggal, keterangan, kategori, jenis, walletId, nominal } = req.body;
    data.transactions.push({
        id: Date.now(),
        tanggal,
        keterangan: keterangan.trim(),
        kategori,
        jenis,
        walletId: parseInt(walletId, 10) || 1,
        toWalletId: null,
        nominal: Math.max(1, parseInt(nominal, 10) || 0)
    });
    res.redirect('/?tab=ringkasan&toast=' + encodeURIComponent('Transaksi berhasil disimpan'));
});

app.post('/transaksi/transfer', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    const { tanggal, fromWallet, toWallet, nominal, catatan } = req.body;
    const wFrom = parseInt(fromWallet, 10);
    const wTo = parseInt(toWallet, 10);
    if (wFrom === wTo) {
        return res.redirect('/?tab=ringkasan&toast=' + encodeURIComponent('Dompet asal dan tujuan tidak boleh sama'));
    }
    const namaFrom = data.wallets.find(w => w.id === wFrom)?.nama || 'Dompet';
    const namaTo = data.wallets.find(w => w.id === wTo)?.nama || 'Dompet';

    data.transactions.push({
        id: Date.now(),
        tanggal,
        keterangan: catatan?.trim() ? catatan.trim() : `Transfer ${namaFrom} → ${namaTo}`,
        kategori: 'Transfer',
        jenis: 'Transfer',
        walletId: wFrom,
        toWalletId: wTo,
        nominal: Math.max(1, parseInt(nominal, 10) || 0)
    });
    res.redirect('/?tab=ringkasan&toast=' + encodeURIComponent('Transfer antar-dompet berhasil'));
});

app.post('/transaksi/update/:id', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    const id = parseInt(req.params.id, 10);
    const { tanggal, keterangan, kategori, jenis, walletId, nominal } = req.body;
    const idx = data.transactions.findIndex(t => t.id === id);
    if (idx !== -1) {
        data.transactions[idx] = {
            ...data.transactions[idx],
            tanggal,
            keterangan: keterangan.trim(),
            kategori,
            jenis,
            walletId: parseInt(walletId, 10) || 1,
            nominal: Math.max(1, parseInt(nominal, 10) || 0)
        };
    }
    res.redirect('/?tab=ringkasan&toast=' + encodeURIComponent('Transaksi diperbarui'));
});

app.get('/transaksi/hapus/:id', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    const id = parseInt(req.params.id, 10);
    data.transactions = data.transactions.filter(t => t.id !== id);
    res.redirect('/?tab=ringkasan&toast=' + encodeURIComponent('Transaksi dihapus'));
});

// ====================================================
// TARGET NABUNG (SETOR & TARIK DENGAN PILIHAN DOMPET)
// ====================================================
app.post('/tabungan/tambah', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    const { nama_barang, target, awal, walletId, target_tanggal } = req.body;
    const targetNum = Math.max(1000, parseInt(target, 10) || 0);
    const awalNum = Math.min(targetNum, Math.max(0, parseInt(awal, 10) || 0));
    const wId = parseInt(walletId, 10) || 1;
    const wObj = data.wallets.find(w => w.id === wId);

    data.savingsGoals.push({
        id: Date.now(),
        nama_barang: nama_barang.trim(),
        target: targetNum,
        terkumpul: awalNum,
        target_tanggal: target_tanggal || '',
        status: 'Aktif'
    });

    if (awalNum > 0) {
        data.transactions.push({
            id: Date.now() + 1,
            tanggal: new Date().toLocaleDateString('en-CA'),
            keterangan: `Setoran Awal Nabung: ${nama_barang.trim()} (dari ${wObj ? wObj.nama : 'Dompet'})`,
            kategori: 'Target Nabung',
            jenis: 'Tabungan Masuk',
            walletId: wId,
            toWalletId: null,
            nominal: awalNum
        });
    }

    res.redirect('/?tab=tabungan&toast=' + encodeURIComponent('Target nabung baru ditambahkan'));
});

app.post('/tabungan/setor/:id', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    const id = parseInt(req.params.id, 10);
    const wId = parseInt(req.body.walletId, 10) || 1;
    const wObj = data.wallets.find(w => w.id === wId);
    const setorReq = Math.max(1, parseInt(req.body.nominal_setor, 10) || 0);
    const item = data.savingsGoals.find(g => g.id === id);

    if (item && item.status === 'Aktif') {
        const sisa = Math.max(0, item.target - item.terkumpul);
        const aktualSetor = Math.min(sisa, setorReq);
        if (aktualSetor > 0) {
            item.terkumpul += aktualSetor;
            data.transactions.push({
                id: Date.now(),
                tanggal: new Date().toLocaleDateString('en-CA'),
                keterangan: `Setor Nabung: ${item.nama_barang} (dari ${wObj ? wObj.nama : 'Dompet'})`,
                kategori: 'Target Nabung',
                jenis: 'Tabungan Masuk',
                walletId: wId,
                toWalletId: null,
                nominal: aktualSetor
            });
        }
    }
    res.redirect('/?tab=tabungan&toast=' + encodeURIComponent(`Berhasil menabung dari ${wObj ? wObj.nama : 'dompet'}`));
});

app.post('/tabungan/tarik/:id', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    const id = parseInt(req.params.id, 10);
    const wId = parseInt(req.body.walletId, 10) || 1;
    const wObj = data.wallets.find(w => w.id === wId);
    const tarikReq = Math.max(1, parseInt(req.body.nominal_tarik, 10) || 0);
    const item = data.savingsGoals.find(g => g.id === id);

    if (item && item.terkumpul > 0) {
        const aktualTarik = Math.min(item.terkumpul, tarikReq);
        item.terkumpul -= aktualTarik;
        data.transactions.push({
            id: Date.now(),
            tanggal: new Date().toLocaleDateString('en-CA'),
            keterangan: `Ambil Tabungan: ${item.nama_barang} (ke ${wObj ? wObj.nama : 'Dompet'})`,
            kategori: 'Tarik Tabungan',
            jenis: 'Tabungan Keluar',
            walletId: wId,
            toWalletId: null,
            nominal: aktualTarik
        });
    }
    res.redirect('/?tab=tabungan&toast=' + encodeURIComponent(`Dana tabungan diambil ke ${wObj ? wObj.nama : 'dompet'}`));
});

app.post('/tabungan/cairkan/:id', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    const id = parseInt(req.params.id, 10);
    const wId = parseInt(req.body.walletId, 10) || 1;
    const wObj = data.wallets.find(w => w.id === wId);
    const item = data.savingsGoals.find(g => g.id === id);

    if (item && item.status === 'Aktif') {
        item.status = 'Tercapai';
        // Dana tabungan dicairkan sebagai pengeluaran pembelian barang (tidak memotong saldo bebas lagi karena sudah dipotong saat setor)
        data.transactions.push({
            id: Date.now(),
            tanggal: new Date().toLocaleDateString('en-CA'),
            keterangan: `Beli Barang Target: ${item.nama_barang} (via ${wObj ? wObj.nama : 'Dompet'})`,
            kategori: 'Target Tercapai',
            jenis: 'Target Selesai',
            walletId: wId,
            toWalletId: null,
            nominal: item.terkumpul
        });
    }
    res.redirect('/?tab=tabungan&toast=' + encodeURIComponent('Selamat! Target barang telah dibeli'));
});

app.get('/tabungan/hapus/:id', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    const id = parseInt(req.params.id, 10);
    data.savingsGoals = data.savingsGoals.filter(g => g.id !== id);
    res.redirect('/?tab=tabungan&toast=' + encodeURIComponent('Target dihapus'));
});

// ====================================================
// TAGIHAN RUTIN (BAYAR BERTAHAP / CICILAN + PILIH DOMPET)
// ====================================================
app.post('/tagihan/tambah', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    const { nama, nominal, jatuh_tempo } = req.body;
    data.bills.push({
        id: Date.now(),
        nama: nama.trim(),
        nominal: Math.max(1000, parseInt(nominal, 10) || 0),
        terbayar: 0,
        jatuh_tempo,
        status: 'Belum Lunas'
    });
    res.redirect('/?tab=tagihan&toast=' + encodeURIComponent('Tagihan rutin ditambahkan'));
});

app.post('/tagihan/bayar/:id', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    const id = parseInt(req.params.id, 10);
    const wId = parseInt(req.body.walletId, 10) || 1;
    const wObj = data.wallets.find(w => w.id === wId);
    const bayarReq = Math.max(1, parseInt(req.body.nominal_bayar, 10) || 0);
    const bill = data.bills.find(b => b.id === id);

    if (bill && bill.status !== 'Lunas') {
        const sisa = Math.max(0, bill.nominal - bill.terbayar);
        const aktualBayar = Math.min(sisa, bayarReq);
        bill.terbayar += aktualBayar;
        bill.status = bill.terbayar >= bill.nominal ? 'Lunas' : 'Cicilan';

        data.transactions.push({
            id: Date.now(),
            tanggal: new Date().toLocaleDateString('en-CA'),
            keterangan: `${bill.status === 'Lunas' ? 'Pelunasan' : 'Cicilan'} Tagihan: ${bill.nama} (via ${wObj ? wObj.nama : 'Dompet'})`,
            kategori: 'Tagihan',
            jenis: 'Pengeluaran',
            walletId: wId,
            toWalletId: null,
            nominal: aktualBayar
        });
    }
    res.redirect('/?tab=tagihan&toast=' + encodeURIComponent(`Pembayaran tagihan via ${wObj ? wObj.nama : 'dompet'} dicatat`));
});

app.get('/tagihan/hapus/:id', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    data.bills = data.bills.filter(b => b.id !== parseInt(req.params.id, 10));
    res.redirect('/?tab=tagihan&toast=' + encodeURIComponent('Tagihan dihapus'));
});

// ====================================================
// UTANG & PIUTANG TEMAN (TAMBAH & CICIL BERTAHAP + DOMPET)
// ====================================================
app.post('/kasbon/tambah', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    const { nama_teman, tipe, keterangan, nominal, walletId } = req.body;
    const nom = Math.max(1000, parseInt(nominal, 10) || 0);
    const wId = parseInt(walletId, 10) || 0;

    data.debts.push({
        id: Date.now(),
        nama_teman: nama_teman.trim(),
        tipe,
        keterangan: keterangan.trim(),
        nominal: nom,
        terbayar: 0,
        status: 'Belum Lunas'
    });

    // Jika user memilih dompet saat mencatat utang/piutang baru, langsung sesuaikan saldo dompet tersebut
    if (wId > 0) {
        const wObj = data.wallets.find(w => w.id === wId);
        const isPiutang = tipe === 'Piutang';
        data.transactions.push({
            id: Date.now() + 1,
            tanggal: new Date().toLocaleDateString('en-CA'),
            keterangan: isPiutang
                ? `Pinjamkan ke ${nama_teman.trim()}: ${keterangan.trim()} (dari ${wObj ? wObj.nama : 'Dompet'})`
                : `Pinjam dari ${nama_teman.trim()}: ${keterangan.trim()} (ke ${wObj ? wObj.nama : 'Dompet'})`,
            kategori: 'Kasbon Teman',
            jenis: isPiutang ? 'Pengeluaran' : 'Pemasukan',
            walletId: wId,
            toWalletId: null,
            nominal: nom
        });
    }

    res.redirect('/?tab=tagihan&toast=' + encodeURIComponent('Catatan utang/piutang disimpan'));
});

// Tambah nominal utang/piutang yang sudah ada
app.post('/kasbon/topup/:id', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    const id = parseInt(req.params.id, 10);
    const tambahan = Math.max(1, parseInt(req.body.nominal_tambah, 10) || 0);
    const wId = parseInt(req.body.walletId, 10) || 0;
    const item = data.debts.find(d => d.id === id);

    if (item) {
        item.nominal += tambahan;
        item.status = item.terbayar >= item.nominal ? 'Lunas' : (item.terbayar > 0 ? 'Cicilan' : 'Belum Lunas');

        if (wId > 0) {
            const wObj = data.wallets.find(w => w.id === wId);
            const isPiutang = item.tipe === 'Piutang';
            data.transactions.push({
                id: Date.now(),
                tanggal: new Date().toLocaleDateString('en-CA'),
                keterangan: isPiutang
                    ? `Tambah Piutang ke ${item.nama_teman} (dari ${wObj ? wObj.nama : 'Dompet'})`
                    : `Tambah Utang dari ${item.nama_teman} (ke ${wObj ? wObj.nama : 'Dompet'})`,
                kategori: 'Kasbon Teman',
                jenis: isPiutang ? 'Pengeluaran' : 'Pemasukan',
                walletId: wId,
                toWalletId: null,
                nominal: tambahan
            });
        }
    }
    res.redirect('/?tab=tagihan&toast=' + encodeURIComponent('Nominal utang/piutang berhasil ditambahkan'));
});

// Bayar atau Terima Cicilan Utang/Piutang
app.post('/kasbon/bayar/:id', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    const id = parseInt(req.params.id, 10);
    const wId = parseInt(req.body.walletId, 10) || 1;
    const wObj = data.wallets.find(w => w.id === wId);
    const bayarReq = Math.max(1, parseInt(req.body.nominal_bayar, 10) || 0);
    const item = data.debts.find(d => d.id === id);

    if (item && item.status !== 'Lunas') {
        const sisa = Math.max(0, item.nominal - item.terbayar);
        const aktual = Math.min(sisa, bayarReq);
        item.terbayar += aktual;
        item.status = item.terbayar >= item.nominal ? 'Lunas' : 'Cicilan';

        const isPiutang = item.tipe === 'Piutang';
        data.transactions.push({
            id: Date.now(),
            tanggal: new Date().toLocaleDateString('en-CA'),
            keterangan: isPiutang
                ? `${item.status === 'Lunas' ? 'Pelunasan' : 'Cicilan'} Piutang dari ${item.nama_teman} (ke ${wObj ? wObj.nama : 'Dompet'})`
                : `${item.status === 'Lunas' ? 'Pelunasan' : 'Cicilan'} Utang ke ${item.nama_teman} (dari ${wObj ? wObj.nama : 'Dompet'})`,
            kategori: 'Kasbon Teman',
            jenis: isPiutang ? 'Pemasukan' : 'Pengeluaran',
            walletId: wId,
            toWalletId: null,
            nominal: aktual
        });
    }
    res.redirect('/?tab=tagihan&toast=' + encodeURIComponent(`Transaksi kasbon (${wObj ? wObj.nama : 'dompet'}) berhasil dicatat`));
});

app.get('/kasbon/hapus/:id', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    data.debts = data.debts.filter(d => d.id !== parseInt(req.params.id, 10));
    res.redirect('/?tab=tagihan&toast=' + encodeURIComponent('Catatan kasbon dihapus'));
});

// ====================================================
// BUDGET, PROFIL AKUN, & RESET BULANAN
// ====================================================
app.post('/budget/update', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    data.budgetLimit = Math.max(10000, parseInt(req.body.budgetLimit, 10) || 100000);
    res.redirect('/?tab=ringkasan&toast=' + encodeURIComponent('Batas budget bulanan diperbarui'));
});

app.post('/profil/update', (req, res) => {
    if (!req.session.auth || req.session.auth.isGuest) return res.redirect('/auth');

    const { nama, password_baru } = req.body;
    const u = registeredUsers.find(user => user.username === req.session.auth.username);
    if (u) {
        if (nama && nama.trim()) {
            u.nama = nama.trim();
            req.session.auth.nama = u.nama;
        }
        if (password_baru && password_baru.trim()) {
            u.password = password_baru.trim();
        }
    }
    res.redirect('/?tab=laporan&toast=' + encodeURIComponent('Profil akun berhasil diperbarui'));
});

app.post('/data/reset-bulan', (req, res) => {
    const data = getActiveData(req);
    if (!data) return res.redirect('/auth');

    const bulanIni = new Date().toLocaleDateString('en-CA').slice(0, 7);
    data.transactions = data.transactions.filter(t => !t.tanggal.startsWith(bulanIni));
    res.redirect('/?tab=laporan&toast=' + encodeURIComponent('Seluruh transaksi bulan ini berhasil di-reset'));
});

app.listen(PORT, () => {
    console.log(`Dompet Mahasiswa Pro aktif di http://localhost:${PORT}`);
});