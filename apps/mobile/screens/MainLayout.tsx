import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Modal,
  TextInput,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  Animated,
  Dimensions,
  Platform,
  LayoutAnimation,
  UIManager,
  Alert,
  ActivityIndicator,
  Image,
  StatusBar,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import { triggerMobileNotificationEmail } from '../lib/triggerNotificationEmail';

import HomeScreen from './HomeScreen';
import CatalogScreen, { invalidateMobileCatalogCache } from './CatalogScreen';
import SettingsScreen from './SettingsScreen';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const { width, height } = Dimensions.get('window');

const smoothLayoutAnim = {
  duration: 250,
  create: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
  update: { type: LayoutAnimation.Types.easeInEaseOut },
  delete: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
};

type ModelLabel = 'Model Lama' | 'Model Baru';

interface ModelAvailability {
  item_id: number;
  model_label: ModelLabel;
  qty_remaining: number;
}

interface CartItem {
  item: any;
  quantity: number;
  note: string;
  model_label: ModelLabel;
  model_stock: number;
}

const mobileCartKey = (itemId: number, modelLabel: ModelLabel = 'Model Lama') =>
  `${itemId}::${modelLabel}`;

export default function MainLayout() {
  const [currentScreen, setCurrentScreen] = useState<'Home' | 'Catalog' | 'Panduan' | 'Tetapan'>('Home');
  const [userProfile, setUserProfile] = useState<any>(null);
  const [profileLoading, setProfileLoading] = useState(true);

  // Global State
  const [cart, setCart] = useState<CartItem[]>([]);
  const [requestRemarks, setRequestRemarks] = useState('');
  const [categories, setCategories] = useState<any[]>([]);
  const [activeCategory, setActiveCategory] = useState<any | null>(null);
  const [catalogRefreshKey, setCatalogRefreshKey] = useState(0);

  // Modals & UI State
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isCategoryExpanded, setIsCategoryExpanded] = useState(false);
  const [isCartOpen, setIsCartOpen] = useState(false);

  const [selectedItem, setSelectedItem] = useState<any | null>(null);
  const [modelOptions, setModelOptions] = useState<ModelAvailability[]>([]);
  const [selectedModel, setSelectedModel] = useState<ModelLabel>('Model Lama');
  const [loadingModels, setLoadingModels] = useState(false);
  const [quantity, setQuantity] = useState('1');
  const [itemNote, setItemNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const slideAnim = useRef(new Animated.Value(-width)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;

  const fetchGlobalData = useCallback(async () => {
    setProfileLoading(true);
    const [authRes, catRes] = await Promise.all([
      supabase.auth.getUser(),
      supabase.from('categories').select('id, name').order('sort_order', { ascending: true }),
    ]);

    if (catRes.data) setCategories(catRes.data);

    const user = authRes.data?.user;
    if (user) {
      const { data: profile } = await supabase
        .from('users')
        .select('id, full_name, jawatan, department_id, role, is_active, avatar, signature_data')
        .eq('id', user.id)
        .single();
      setUserProfile(profile);
    }
    setProfileLoading(false);
  }, []);

  useEffect(() => {
    fetchGlobalData();
  }, [fetchGlobalData]);

  const toggleMenu = (open: boolean) => {
    const useNative = Platform.OS !== 'web';
    if (open) {
      setIsMenuOpen(true);
      Animated.parallel([
        Animated.spring(slideAnim, { toValue: 0, friction: 9, tension: 60, useNativeDriver: useNative }),
        Animated.timing(fadeAnim, { toValue: 1, duration: 250, useNativeDriver: useNative }),
      ]).start();
    } else {
      Animated.parallel([
        Animated.timing(slideAnim, { toValue: -width, duration: 250, useNativeDriver: useNative }),
        Animated.timing(fadeAnim, { toValue: 0, duration: 250, useNativeDriver: useNative }),
      ]).start(() => setIsMenuOpen(false));
    }
  };

  const navigateTo = (screen: 'Home' | 'Catalog' | 'Panduan' | 'Tetapan', category: any = null) => {
    LayoutAnimation.configureNext(smoothLayoutAnim);
    setActiveCategory(category);
    setCurrentScreen(screen);
    toggleMenu(false);
  };

  // --- CART LOGIC ---
  const openQuantityModal = (item: any) => {
    if ((item?.current_stock ?? 0) <= 0) {
      Alert.alert('Stok Habis', `${item?.name || 'Item ini'} kehabisan stok buat masa ini.`);
      return;
    }
    const existing = cart.find(
      (c) => mobileCartKey(c.item.id, c.model_label) === mobileCartKey(item.id, 'Model Lama')
    );
    setSelectedItem(item);
    setModelOptions([]);
    setSelectedModel('Model Lama');
    setLoadingModels(true);
    setQuantity('1');
    setItemNote(existing?.note ?? '');

    supabase
      .rpc('get_item_model_availability', { p_item_ids: [item.id] })
      .then(
        ({ data }) => {
          if (data) {
            const opts = (data as ModelAvailability[]).filter((m) => m.qty_remaining > 0);
            setModelOptions(opts);
            if (opts.length === 1) {
              setSelectedModel(opts[0].model_label);
            } else {
              setSelectedModel('Model Lama');
            }
          }
          setLoadingModels(false);
        },
        () => setLoadingModels(false)
      );
  };

  const hasBothModels =
    modelOptions.some((m) => m.model_label === 'Model Lama' && m.qty_remaining > 0) &&
    modelOptions.some((m) => m.model_label === 'Model Baru' && m.qty_remaining > 0);

  const selectedModelStock =
    modelOptions.find((m) => m.model_label === selectedModel)?.qty_remaining ??
    selectedItem?.current_stock ??
    0;

  const addToCart = () => {
    const qty = parseInt(quantity, 10);
    if (isNaN(qty) || qty <= 0) return Alert.alert('Ralat', 'Kuantiti tidak sah.');

    const key = mobileCartKey(selectedItem.id, selectedModel);
    const existingIndex = cart.findIndex((c) => mobileCartKey(c.item.id, c.model_label) === key);
    const currentCartQty = existingIndex >= 0 ? cart[existingIndex].quantity : 0;
    const totalQty = currentCartQty + qty;
    const maxAllowed = selectedModelStock;

    if (totalQty > maxAllowed) {
      return Alert.alert(
        'Stok Tidak Mencukupi',
        `Jumlah yang dipohon (${totalQty}) melebihi baki stok semasa iaitu ${maxAllowed}.`
      );
    }

    LayoutAnimation.configureNext(smoothLayoutAnim);
    const cleanNote = itemNote.trim();
    if (existingIndex >= 0) {
      const newCart = [...cart];
      newCart[existingIndex] = {
        ...newCart[existingIndex],
        quantity: totalQty,
        model_label: selectedModel,
        model_stock: maxAllowed,
        note: cleanNote || newCart[existingIndex].note,
      };
      setCart(newCart);
    } else {
      setCart([
        ...cart,
        {
          item: selectedItem,
          quantity: qty,
          note: cleanNote,
          model_label: selectedModel,
          model_stock: maxAllowed,
        },
      ]);
    }
    setSelectedItem(null);
    setQuantity('1');
    setItemNote('');
  };

  const updateCartQty = (itemId: number, delta: number, modelLabel: ModelLabel = 'Model Lama') => {
    const key = mobileCartKey(itemId, modelLabel);
    const itemInCart = cart.find((c) => mobileCartKey(c.item.id, c.model_label) === key);
    if (!itemInCart) return;

    const newQty = itemInCart.quantity + delta;
    const maxAllowed = itemInCart.model_stock ?? itemInCart.item.current_stock;
    if (newQty > maxAllowed) {
      return Alert.alert('Stok Maksimum', 'Anda tidak boleh memohon lebih daripada baki sedia ada.');
    }
    if (newQty <= 0) return;

    LayoutAnimation.configureNext(smoothLayoutAnim);
    setCart(
      cart.map((c) =>
        mobileCartKey(c.item.id, c.model_label) === key ? { ...c, quantity: newQty } : c
      )
    );
  };

  const updateCartNote = (itemId: number, text: string, modelLabel: ModelLabel = 'Model Lama') => {
    const key = mobileCartKey(itemId, modelLabel);
    setCart((prev) =>
      prev.map((c) =>
        mobileCartKey(c.item.id, c.model_label) === key ? { ...c, note: text } : c
      )
    );
  };

  const removeFromCart = (itemId: number, modelLabel: ModelLabel = 'Model Lama') => {
    const key = mobileCartKey(itemId, modelLabel);
    LayoutAnimation.configureNext(smoothLayoutAnim);
    setCart(cart.filter((c) => mobileCartKey(c.item.id, c.model_label) !== key));
  };

  const missingSignature = !userProfile?.signature_data || !String(userProfile.signature_data).trim();
  const missingJawatan = !userProfile?.jawatan || !String(userProfile.jawatan).trim();
  const missingDept = !userProfile?.department_id;
  const isProfileIncomplete = missingSignature || missingJawatan || missingDept;
  const canSubmitCart = !missingSignature;

  const reorderRequestItems = async (reqItems: any[]) => {
    if (!reqItems || reqItems.length === 0) {
      Alert.alert('Tiada Item', 'Permohonan ini tidak mempunyai senarai barangan.');
      return;
    }

    const itemIds = Array.from(new Set(reqItems.map((ri) => ri.item_id).filter(Boolean)));
    if (itemIds.length === 0) {
      Alert.alert('Tiada Item', 'Item tidak dijumpai dalam katalog.');
      return;
    }

      const { data: liveItems, error } = await supabase
        .from('items')
        .select('id, item_code, name, current_stock, unit, is_active')
        .in('id', itemIds);

      if (error) {
        Alert.alert('Ralat', `Gagal menyemak baki stok: ${error.message}`);
        return;
      }

      const { data: availRows, error: availError } = await supabase.rpc('get_item_model_availability', {
        p_item_ids: itemIds,
      });
      const availOk = !availError && Array.isArray(availRows);
      const availMap = new Map<string, number>();
      if (availOk) {
        for (const a of availRows as ModelAvailability[]) {
          availMap.set(mobileCartKey(a.item_id, a.model_label), a.qty_remaining);
        }
      }

      const liveMap = new Map<number, any>((liveItems ?? []).map((it: any) => [it.id, it]));
      const skipped: string[] = [];
      const adjusted: string[] = [];
      let addedCount = 0;

      const nextCart = [...cart];

      for (const ri of reqItems) {
        const live = liveMap.get(ri.item_id);
        const fallbackName = ri.items?.name || `Item #${ri.item_id}`;
        const reqModel: ModelLabel = ri.model_label === 'Model Baru' ? 'Model Baru' : 'Model Lama';
        const modelSuffix = reqModel === 'Model Baru' ? ' [Model Baru]' : '';
        const key = mobileCartKey(ri.item_id, reqModel);
        const modelStock = availOk ? (availMap.get(key) ?? 0) : (live?.current_stock ?? 0);

        if (!live || live.is_active === false || (live.current_stock ?? 0) <= 0 || modelStock <= 0) {
          skipped.push(`${live?.name || fallbackName}${modelSuffix}`);
          continue;
        }

        const desiredQty = Math.max(1, ri.qty_requested ?? ri.qty_approved ?? 1);
        const existingIdx = nextCart.findIndex(
          (c) => mobileCartKey(c.item.id, c.model_label) === key
        );
        const existingQty = existingIdx >= 0 ? nextCart[existingIdx].quantity : 0;
        const availableToAdd = Math.max(0, modelStock - existingQty);

        if (availableToAdd <= 0) {
          adjusted.push(`${live.name}${modelSuffix} (sudah mencapai baki maksimum dalam troli)`);
          continue;
        }

        const qtyToAdd = Math.min(desiredQty, availableToAdd);
        if (qtyToAdd < desiredQty) {
          adjusted.push(`${live.name}${modelSuffix} (dilaraskan ke ${existingQty + qtyToAdd}/${modelStock} ${live.unit || ''})`);
        }

        const cleanNote = (ri.note_requester || '').trim();
        if (existingIdx >= 0) {
          nextCart[existingIdx] = {
            ...nextCart[existingIdx],
            item: live,
            quantity: existingQty + qtyToAdd,
            model_stock: modelStock,
            note: cleanNote || nextCart[existingIdx].note,
          };
        } else {
          nextCart.push({
            item: live,
            quantity: qtyToAdd,
            note: cleanNote,
            model_label: reqModel,
            model_stock: modelStock,
          });
        }
        addedCount += 1;
      }

    if (addedCount === 0) {
      Alert.alert(
        'Tidak Dapat Dimohon Semula',
        skipped.length > 0
          ? `Semua item dalam permohonan ini telah habis stok atau tidak aktif: ${skipped.join(', ')}.`
          : 'Semua item sudah mencapai had baki stok dalam troli anda.'
      );
      return;
    }

    LayoutAnimation.configureNext(smoothLayoutAnim);
    setCart(nextCart);
    setIsCartOpen(true);

    if (skipped.length > 0 || adjusted.length > 0) {
      const notes: string[] = [];
      if (skipped.length > 0) notes.push(`Dikecualikan (Habis Stok): ${skipped.join(', ')}`);
      if (adjusted.length > 0) notes.push(`Kuantiti dilaraskan: ${adjusted.join(', ')}`);
      Alert.alert('Sebahagian Item Disalin ke Troli', notes.join('\n\n'));
    }
  };

  const submitCartRequest = async () => {
    if (cart.length === 0) return;
    if (!userProfile?.id) return Alert.alert('Ralat', 'Profil belum dimuatkan. Cuba sebentar lagi.');
    if (missingSignature) {
      Alert.alert(
        'Tandatangan Digital Diperlukan',
        'Sila lengkapkan tandatangan digital anda di halaman Tetapan sebelum menghantar permohonan.',
        [
          { text: 'Batal', style: 'cancel' },
          {
            text: 'Ke Tetapan',
            onPress: () => {
              setIsCartOpen(false);
              navigateTo('Tetapan');
            },
          },
        ]
      );
      return;
    }
    setIsSubmitting(true);
    try {
      const { data: newRequestId, error } = await supabase.rpc('submit_request', {
        p_lines: cart.map((c) => ({
          item_id: c.item.id,
          qty: c.quantity,
          note: c.note.trim() || null,
          model_label: c.model_label ?? 'Model Lama',
        })),
        p_remarks: requestRemarks.trim() || `Permohonan (${cart.length} item) dari mobile.`,
      });
      if (error) throw error;

      if (newRequestId) {
        triggerMobileNotificationEmail({
          event: 'request_submitted',
          requestId: Number(newRequestId),
        });
      }

      Alert.alert('Berjaya', 'Permohonan anda telah berjaya dihantar untuk semakan Pegawai Stor.');
      LayoutAnimation.configureNext(smoothLayoutAnim);
      setCart([]);
      setRequestRemarks('');
      setIsCartOpen(false);
      invalidateMobileCatalogCache();
      setCatalogRefreshKey((k) => k + 1);
      navigateTo('Home');
    } catch (error: any) {
      Alert.alert('Gagal', error.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (profileLoading) {
    return (
      <SafeAreaView style={styles.inactiveContainer}>
        <ActivityIndicator size="large" color="#5138a1" />
      </SafeAreaView>
    );
  }

  if (userProfile && userProfile.is_active === false) {
    return (
      <SafeAreaView style={styles.inactiveContainer}>
        <View style={styles.inactiveCard}>
          <View style={styles.inactiveIconWrap}>
            <Feather name="alert-triangle" size={32} color="#d97706" />
          </View>
          <Text style={styles.inactiveTitle}>Akaun Tidak Aktif</Text>
          <Text style={styles.inactiveDesc}>
            Akaun anda telah dinyahaktifkan oleh Pentadbir Sistem. Sila hubungi Unit Stor Jabatan Perbendaharaan untuk bantuan lanjut.
          </Text>
          <TouchableOpacity style={styles.inactiveRefreshBtn} onPress={fetchGlobalData} activeOpacity={0.7}>
            <Feather name="refresh-cw" size={16} color="#5138a1" style={{ marginRight: 8 }} />
            <Text style={styles.inactiveRefreshText}>Semak Semula Status</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.inactiveLogoutBtn} onPress={() => supabase.auth.signOut()} activeOpacity={0.7}>
            <Feather name="log-out" size={16} color="#ffffff" style={{ marginRight: 8 }} />
            <Text style={styles.inactiveLogoutText}>Log Keluar</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* GLOBAL HEADER */}
      <View style={styles.headerContainer}>
        <TouchableOpacity activeOpacity={0.6} style={styles.menuIcon} onPress={() => toggleMenu(true)}>
          <Feather name="menu" size={28} color="#5138a1" />
        </TouchableOpacity>

        <Text style={styles.headerTitle}>
          {currentScreen === 'Home'
            ? 'Utama'
            : currentScreen === 'Panduan'
            ? 'Panduan Pengguna'
            : currentScreen === 'Tetapan'
            ? 'Tetapan'
            : activeCategory
            ? activeCategory.name
            : 'Semua Katalog'}
        </Text>

        <TouchableOpacity activeOpacity={0.6} style={styles.menuIcon} onPress={() => setIsCartOpen(true)}>
          <Feather name="shopping-cart" size={24} color="#5138a1" />
          {cart.length > 0 && (
            <View style={styles.cartBadge}>
              <Text style={styles.cartBadgeText}>{cart.length}</Text>
            </View>
          )}
        </TouchableOpacity>
      </View>

      {/* DYNAMIC SCREEN RENDERING */}
      <View style={styles.screenWrapper}>
        {currentScreen === 'Home' && (
          <HomeScreen
            userProfile={userProfile}
            openQuantityModal={openQuantityModal}
            navigateTo={navigateTo}
            onRefreshProfile={fetchGlobalData}
            onReorderRequest={reorderRequestItems}
            refreshKey={catalogRefreshKey}
          />
        )}
        {currentScreen === 'Catalog' && (
          <CatalogScreen
            activeCategory={activeCategory}
            openQuantityModal={openQuantityModal}
            refreshKey={catalogRefreshKey}
          />
        )}
        {currentScreen === 'Tetapan' && (
          <SettingsScreen
            onProfileUpdated={fetchGlobalData}
            onProfileSavedNavigateHome={() => navigateTo('Home')}
          />
        )}
        {currentScreen === 'Panduan' && (
          <ScrollView contentContainerStyle={styles.guideScroll} showsVerticalScrollIndicator={false}>
            <View style={styles.guideCard}>
              <Text style={styles.guideHeading}>Panduan Ringkas Sistem Stor MDR</Text>
              <Text style={styles.guideSub}>Tatacara permohonan &amp; pengesahan stok (KEW.PS-8)</Text>

              <View style={styles.guideStep}>
                <Text style={styles.guideStepTitle}>1. Pilih Barangan dari Katalog</Text>
                <Text style={styles.guideStepText}>
                  Buka menu &ldquo;Kategori Katalog&rdquo;, cari item mengikut nama atau No. Kod, masukkan kuantiti serta ruangan Catatan (KEW.PS-8) jika perlu, dan tambah ke troli.
                </Text>
              </View>

              <View style={styles.guideStep}>
                <Text style={styles.guideStepTitle}>2. Hantar Permohonan Stok</Text>
                <Text style={styles.guideStepText}>
                  Tekan ikon troli di penjuru kanan atas, semak senarai serta catatan setiap item, kemudian tekan &ldquo;Hantar Permohonan&rdquo;. Permohonan anda akan dihantar kepada Pegawai Stor untuk semakan dan kelulusan.
                </Text>
              </View>

              <View style={styles.guideStep}>
                <Text style={styles.guideStepTitle}>3. Pengesahan Penerimaan Barangan</Text>
                <Text style={styles.guideStepText}>
                  Setelah permohonan bertukar status kepada &ldquo;Diluluskan · Sedia Diambil&rdquo;, ambil barangan di Stor Pusat dan tekan &ldquo;Sahkan Penerimaan&rdquo;. Jika kuantiti fizikal kurang daripada diluluskan, laraskan kuantiti diterima dan isi ruangan Catatan perbezaan.
                </Text>
              </View>

              <View style={styles.guideStep}>
                <Text style={styles.guideStepTitle}>4. Lupa Kata Laluan</Text>
                <Text style={styles.guideStepText}>
                  Di skrin Log Masuk, tekan &ldquo;Lupa Kata Laluan?&rdquo; dan masukkan e-mel berdaftar. Klik pautan pemulihan dalam e-mel atau masukkan kod OTP pemulihan terus di aplikasi untuk menetapkan kata laluan baharu.
                </Text>
              </View>
            </View>
          </ScrollView>
        )}
      </View>

      {/* UNIFIED GLOBAL MENU */}
      <Modal visible={isMenuOpen} transparent animationType="none">
        <View style={styles.drawerWrapper}>
          <Animated.View style={[styles.drawerOverlay, { opacity: fadeAnim }]}>
            <TouchableOpacity style={styles.drawerCloseArea} onPress={() => toggleMenu(false)} activeOpacity={1} />
          </Animated.View>
          <Animated.View style={[styles.drawerContent, { transform: [{ translateX: slideAnim }] }]}>
            <View style={styles.drawerHeader}>
              <View style={styles.drawerLogoShadow}>
                <Image source={require('../assets/logo-mdr.png')} style={styles.drawerLogo} resizeMode="contain" />
              </View>
              <Text style={styles.drawerTitle}>Sistem Stor</Text>
              <Text style={styles.drawerSubtitle}>Majlis Daerah Raub</Text>
            </View>
            <ScrollView style={styles.drawerScroll}>
              <TouchableOpacity
                activeOpacity={0.7}
                style={[styles.drawerItem, currentScreen === 'Home' && styles.drawerItemActive]}
                onPress={() => navigateTo('Home')}
              >
                <Feather name="home" size={20} color={currentScreen === 'Home' ? '#5138a1' : '#6b7280'} style={styles.drawerItemIcon} />
                <Text style={[styles.drawerItemText, currentScreen === 'Home' && styles.drawerItemTextActive]}>Halaman Utama</Text>
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.7}
                style={styles.drawerItem}
                onPress={() => {
                  LayoutAnimation.configureNext(smoothLayoutAnim);
                  setIsCategoryExpanded(!isCategoryExpanded);
                }}
              >
                <Feather name="grid" size={20} color={currentScreen === 'Catalog' ? '#5138a1' : '#6b7280'} style={styles.drawerItemIcon} />
                <Text style={[styles.drawerItemText, currentScreen === 'Catalog' && styles.drawerItemTextActive]}>Kategori Katalog</Text>
                <Feather name={isCategoryExpanded ? 'chevron-up' : 'chevron-down'} size={20} color="#6b7280" />
              </TouchableOpacity>

              {isCategoryExpanded && (
                <View style={styles.submenu}>
                  <TouchableOpacity activeOpacity={0.7} style={styles.submenuItem} onPress={() => navigateTo('Catalog', null)}>
                    <Text style={[styles.submenuText, currentScreen === 'Catalog' && activeCategory === null && styles.submenuTextActive]}>
                      Semua Kategori
                    </Text>
                  </TouchableOpacity>
                  {categories.map((cat) => (
                    <TouchableOpacity key={cat.id} activeOpacity={0.7} style={styles.submenuItem} onPress={() => navigateTo('Catalog', cat)}>
                      <Text style={[styles.submenuText, activeCategory?.id === cat.id && styles.submenuTextActive]}>{cat.name}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              <View style={styles.divider} />

              <TouchableOpacity
                activeOpacity={0.7}
                style={[styles.drawerItem, currentScreen === 'Panduan' && styles.drawerItemActive]}
                onPress={() => navigateTo('Panduan')}
              >
                <Feather name="help-circle" size={20} color={currentScreen === 'Panduan' ? '#5138a1' : '#6b7280'} style={styles.drawerItemIcon} />
                <Text style={[styles.drawerItemText, currentScreen === 'Panduan' && styles.drawerItemTextActive]}>Panduan Pengguna</Text>
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.7}
                style={[styles.drawerItem, currentScreen === 'Tetapan' && styles.drawerItemActive]}
                onPress={() => navigateTo('Tetapan')}
              >
                <Feather name="settings" size={20} color={currentScreen === 'Tetapan' ? '#5138a1' : '#6b7280'} style={styles.drawerItemIcon} />
                <Text style={[styles.drawerItemText, currentScreen === 'Tetapan' && styles.drawerItemTextActive]}>Tetapan</Text>
              </TouchableOpacity>
            </ScrollView>
            <TouchableOpacity activeOpacity={0.7} style={styles.logoutBtn} onPress={() => supabase.auth.signOut()}>
              <Feather name="log-out" size={20} color="#ef4444" style={styles.drawerItemIcon} />
              <Text style={styles.logoutText}>Log Keluar</Text>
            </TouchableOpacity>
          </Animated.View>
        </View>
      </Modal>

      {/* QUANTITY & CATATAN (KEW.PS-8) MODAL */}
      <Modal visible={selectedItem !== null} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Tambah ke Troli</Text>
            <Text style={styles.modalSubtitle}>
              {selectedItem?.item_code ? `${selectedItem.item_code} · ` : ''}
              {selectedItem?.name}
            </Text>
            <Text style={styles.modalText}>
              Baki Semasa: {selectedModelStock}{' '}
              {selectedItem?.unit}
            </Text>

            {hasBothModels && (
              <View style={styles.modelPickerWrap}>
                <Text style={styles.label}>Pilih Model:</Text>
                <View style={styles.modelPickerRow}>
                  {(['Model Lama', 'Model Baru'] as const).map((m) => {
                    const opt = modelOptions.find((x) => x.model_label === m);
                    const baki = opt?.qty_remaining ?? 0;
                    const active = selectedModel === m;
                    return (
                      <TouchableOpacity
                        key={m}
                        activeOpacity={0.7}
                        onPress={() => {
                          setSelectedModel(m);
                          const existingForModel = cart.find(
                            (c) =>
                              selectedItem &&
                              mobileCartKey(c.item.id, c.model_label) ===
                                mobileCartKey(selectedItem.id, m)
                          );
                          setItemNote(existingForModel?.note ?? '');
                        }}
                        style={[styles.modelBtn, active && styles.modelBtnActive]}
                      >
                        <Text style={[styles.modelBtnTitle, active && styles.modelBtnTitleActive]}>
                          {m}
                        </Text>
                        <Text style={[styles.modelBtnSub, active && styles.modelBtnSubActive]}>
                          Baki: {baki}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            )}

            <Text style={styles.label}>Kuantiti Dipohon:</Text>
            <TextInput
              style={styles.modalInput}
              keyboardType="numeric"
              value={quantity}
              onChangeText={setQuantity}
            />

            <Text style={styles.label}>Catatan Item KEW.PS-8 (Pilihan):</Text>
            <TextInput
              style={[styles.modalInput, styles.noteInput]}
              placeholder="Cth: Kegunaan mesyuarat / pejabat..."
              placeholderTextColor="#9ca3af"
              value={itemNote}
              onChangeText={setItemNote}
              multiline
            />

            <View style={styles.modalActions}>
              <TouchableOpacity
                activeOpacity={0.7}
                style={[styles.modalButton, styles.cancelButton]}
                onPress={() => {
                  setSelectedItem(null);
                  setItemNote('');
                }}
              >
                <Text style={styles.cancelText}>Batal</Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.7}
                disabled={loadingModels}
                style={[styles.modalButton, styles.submitButton, loadingModels && { opacity: 0.6 }]}
                onPress={addToCart}
              >
                <Text style={styles.submitText}>{loadingModels ? 'Menyemak...' : 'Tambah'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* GLOBAL CART MODAL */}
      <Modal visible={isCartOpen} transparent animationType="slide">
        <View style={styles.cartOverlay}>
          <View style={styles.cartContent}>
            <View style={styles.cartHeader}>
              <Text style={styles.cartTitle}>Troli Permohonan</Text>
              <TouchableOpacity onPress={() => setIsCartOpen(false)}>
                <Feather name="x" size={24} color="#6b7280" />
              </TouchableOpacity>
            </View>
            {cart.length === 0 ? (
              <View style={styles.emptyCart}>
                <Feather name="shopping-cart" size={48} color="#d1d5db" />
                <Text style={styles.emptyCartText}>Troli anda kosong.</Text>
              </View>
            ) : (
              <ScrollView style={styles.cartList}>
                {cart.map((c) => {
                  const lineKey = mobileCartKey(c.item.id, c.model_label);
                  const lineMax = c.model_stock ?? c.item.current_stock;
                  return (
                  <View key={lineKey} style={styles.cartItemBlock}>
                    <View style={styles.cartItem}>
                      <View style={styles.cartItemInfo}>
                        <Text style={styles.cartItemName}>
                          {c.item.item_code ? `${c.item.item_code} · ` : ''}
                          {c.item.name}
                        </Text>
                        <Text style={styles.cartItemQty}>
                          Baki: {lineMax} {c.item.unit}
                          {c.model_label === 'Model Baru' ? ' · Model Baru' : ''}
                        </Text>
                      </View>
                      <View style={styles.cartCounterContainer}>
                        <TouchableOpacity style={styles.counterBtn} onPress={() => updateCartQty(c.item.id, -1, c.model_label)}>
                          <Feather name="minus" size={16} color="#5138a1" />
                        </TouchableOpacity>
                        <Text style={styles.counterText}>{c.quantity}</Text>
                        <TouchableOpacity style={styles.counterBtn} onPress={() => updateCartQty(c.item.id, 1, c.model_label)}>
                          <Feather name="plus" size={16} color="#5138a1" />
                        </TouchableOpacity>
                      </View>
                      <TouchableOpacity onPress={() => removeFromCart(c.item.id, c.model_label)} style={styles.removeBtn}>
                        <Feather name="trash-2" size={20} color="#ef4444" />
                      </TouchableOpacity>
                    </View>
                    <TextInput
                      style={styles.cartNoteInput}
                      placeholder="Catatan item KEW.PS-8 (pilihan)..."
                      placeholderTextColor="#9ca3af"
                      value={c.note}
                      onChangeText={(text) => updateCartNote(c.item.id, text, c.model_label)}
                    />
                  </View>
                  );
                })}

                <View style={styles.remarksWrap}>
                  <Text style={styles.remarksLabel}>Catatan Keseluruhan Permohonan (Pilihan):</Text>
                  <TextInput
                    style={styles.remarksInput}
                    placeholder="Cth: Untuk program / operasi jabatan..."
                    placeholderTextColor="#9ca3af"
                    value={requestRemarks}
                    onChangeText={setRequestRemarks}
                    multiline
                  />
                </View>
              </ScrollView>
            )}
            <View style={styles.cartFooter}>
              {missingSignature && (
                <View style={styles.cartGuardrailBox}>
                  <View style={styles.cartGuardrailRow}>
                    <Feather name="alert-triangle" size={18} color="#b45309" style={{ marginTop: 2 }} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.cartGuardrailTitle}>Tandatangan Digital Diperlukan</Text>
                      <Text style={styles.cartGuardrailText}>
                        Sila tetapkan tandatangan digital di halaman Tetapan sebelum menghantar permohonan.
                      </Text>
                    </View>
                  </View>
                  {(missingSignature || isProfileIncomplete) && (
                    <TouchableOpacity
                      style={styles.cartGuardrailBtn}
                      onPress={() => {
                        setIsCartOpen(false);
                        navigateTo('Tetapan');
                      }}
                    >
                      <Feather name="settings" size={14} color="#ffffff" />
                      <Text style={styles.cartGuardrailBtnText}>Ke Tetapan</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
              <TouchableOpacity
                style={[styles.checkoutBtn, (cart.length === 0 || !canSubmitCart) && styles.checkoutBtnDisabled]}
                disabled={cart.length === 0 || isSubmitting || !canSubmitCart}
                onPress={submitCartRequest}
              >
                <Text style={styles.checkoutBtnText}>{isSubmitting ? 'Menghantar...' : 'Hantar Permohonan'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f4effc' },
  inactiveContainer: { flex: 1, backgroundColor: '#f4effc', justifyContent: 'center', alignItems: 'center', padding: 24 },
  inactiveCard: { width: '100%', maxWidth: 400, backgroundColor: '#ffffff', borderRadius: 28, padding: 28, alignItems: 'center', shadowColor: '#000', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.08, shadowRadius: 14, elevation: 5 },
  inactiveIconWrap: { width: 68, height: 68, borderRadius: 34, backgroundColor: '#fef3c7', justifyContent: 'center', alignItems: 'center', marginBottom: 16 },
  inactiveTitle: { fontSize: 20, fontWeight: '900', color: '#1f2937', textAlign: 'center', marginBottom: 10 },
  inactiveDesc: { fontSize: 14, color: '#6b7280', textAlign: 'center', lineHeight: 21, marginBottom: 22 },
  inactiveRefreshBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', width: '100%', paddingVertical: 13, borderRadius: 14, borderWidth: 1, borderColor: '#5138a1', backgroundColor: '#f5f3ff', marginBottom: 10 },
  inactiveRefreshText: { color: '#5138a1', fontWeight: '800', fontSize: 14 },
  inactiveLogoutBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', width: '100%', paddingVertical: 13, borderRadius: 14, backgroundColor: '#ef4444' },
  inactiveLogoutText: { color: '#ffffff', fontWeight: '800', fontSize: 14 },

  headerContainer: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingTop: 20, paddingBottom: 10, backgroundColor: '#fff', borderBottomWidth: 1, borderColor: '#f3f4f6' },
  menuIcon: { padding: 4, position: 'relative' },
  headerTitle: { fontSize: 18, fontWeight: '800', color: '#1f2937' },
  cartBadge: { position: 'absolute', top: -4, right: -4, backgroundColor: '#ef4444', borderRadius: 10, width: 20, height: 20, justifyContent: 'center', alignItems: 'center', borderWidth: 2, borderColor: '#fff' },
  cartBadgeText: { color: '#fff', fontSize: 10, fontWeight: 'bold' },
  screenWrapper: { flex: 1 },

  guideScroll: { padding: 20, paddingBottom: 60 },
  guideCard: { backgroundColor: '#ffffff', borderRadius: 24, padding: 22, shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 3 },
  guideHeading: { fontSize: 20, fontWeight: '900', color: '#1f2937' },
  guideSub: { fontSize: 13, color: '#5138a1', fontWeight: '700', marginTop: 4, marginBottom: 18 },
  guideStep: { backgroundColor: '#f9fafb', borderRadius: 14, padding: 14, marginBottom: 12, borderWidth: 1, borderColor: '#e5e7eb' },
  guideStepTitle: { fontSize: 14, fontWeight: '800', color: '#1f2937', marginBottom: 4 },
  guideStepText: { fontSize: 13, color: '#4b5563', lineHeight: 19 },

  drawerWrapper: { flex: 1, flexDirection: 'row' },
  drawerOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)' },
  drawerCloseArea: { flex: 1 },
  drawerContent: { position: 'absolute', top: 0, bottom: 0, left: 0, width: width * 0.75, maxWidth: 400, backgroundColor: '#ffffff', shadowColor: '#000', shadowOffset: { width: 5, height: 0 }, shadowOpacity: 0.2, shadowRadius: 10, elevation: 10, zIndex: 2 },
  drawerHeader: {
    backgroundColor: '#5138a1',
    paddingHorizontal: 24,
    paddingTop: Platform.OS === 'android' ? Math.max((StatusBar.currentHeight ?? 24) + 20, 48) : 50,
    paddingBottom: 24,
    alignItems: 'center',
    borderBottomRightRadius: 30,
  },
  drawerLogoShadow: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.22,
    shadowRadius: 8,
  },
  drawerLogo: { width: 88, height: 88 },
  drawerTitle: { color: '#ffffff', fontSize: 22, fontWeight: '800', marginTop: 14, textAlign: 'center' },
  drawerSubtitle: { color: '#d8b4fe', fontSize: 14, marginTop: 4, textAlign: 'center' },
  drawerScroll: { flex: 1, paddingTop: 20 },
  drawerItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: 16, paddingHorizontal: 24 },
  drawerItemActive: { backgroundColor: '#f5f3ff', borderRightWidth: 3, borderColor: '#5138a1' },
  drawerItemIcon: { marginRight: 16 },
  drawerItemText: { flex: 1, fontSize: 16, fontWeight: '600', color: '#4b5563' },
  drawerItemTextActive: { color: '#5138a1', fontWeight: '800' },
  submenu: { backgroundColor: '#f9fafb', paddingVertical: 8, paddingHorizontal: 24 },
  submenuItem: { paddingVertical: 12, paddingLeft: 36 },
  submenuText: { fontSize: 15, color: '#6b7280', fontWeight: '500' },
  submenuTextActive: { color: '#5138a1', fontWeight: '800' },
  divider: { height: 1, backgroundColor: '#e5e7eb', marginVertical: 8, marginHorizontal: 24 },
  logoutBtn: { flexDirection: 'row', alignItems: 'center', padding: 24, borderTopWidth: 1, borderColor: '#e5e7eb', backgroundColor: '#fef2f2' },
  logoutText: { fontSize: 16, fontWeight: '700', color: '#ef4444' },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 24 },
  modalContent: { backgroundColor: '#ffffff', padding: 24, borderRadius: 24 },
  modalTitle: { fontSize: 20, fontWeight: '800', color: '#1f2937' },
  modalSubtitle: { fontSize: 16, fontWeight: '600', color: '#6b7280', marginTop: 8, marginBottom: 4 },
  modalText: { fontSize: 15, marginBottom: 12, color: '#5138a1', fontWeight: '700' },
  modelPickerWrap: { marginBottom: 8 },
  modelPickerRow: { flexDirection: 'row', gap: 10 },
  modelBtn: { flex: 1, borderWidth: 1.5, borderColor: '#e5e7eb', borderRadius: 12, paddingVertical: 10, paddingHorizontal: 12, backgroundColor: '#ffffff' },
  modelBtnActive: { borderColor: '#5138a1', backgroundColor: '#f5f3ff' },
  modelBtnTitle: { fontSize: 13, fontWeight: '800', color: '#4b5563' },
  modelBtnTitleActive: { color: '#5138a1' },
  modelBtnSub: { fontSize: 12, fontWeight: '600', color: '#6b7280', marginTop: 2 },
  modelBtnSubActive: { color: '#5138a1' },
  label: { fontSize: 13, fontWeight: '700', marginTop: 10, marginBottom: 6, color: '#1f2937' },
  modalInput: { borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 12, padding: 14, fontSize: 15, backgroundColor: '#f9fafb', color: '#1f2937' },
  noteInput: { minHeight: 64, textAlignVertical: 'top' },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 20, gap: 12 },
  modalButton: { paddingVertical: 12, paddingHorizontal: 24, borderRadius: 12 },
  cancelButton: { backgroundColor: '#f3f4f6' },
  submitButton: { backgroundColor: '#5138a1' },
  cancelText: { color: '#4b5563', fontWeight: '700' },
  submitText: { color: '#ffffff', fontWeight: '700' },

  cartOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  cartContent: { backgroundColor: '#ffffff', borderTopLeftRadius: 30, borderTopRightRadius: 30, height: height * 0.82, padding: 24 },
  cartHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  cartTitle: { fontSize: 22, fontWeight: '800', color: '#1f2937' },
  emptyCart: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  emptyCartText: { marginTop: 16, fontSize: 16, color: '#9ca3af', fontWeight: '600' },
  cartList: { flex: 1 },
  cartItemBlock: { paddingVertical: 12, borderBottomWidth: 1, borderColor: '#f3f4f6' },
  cartItem: { flexDirection: 'row', alignItems: 'center' },
  cartItemInfo: { flex: 1, paddingRight: 12 },
  cartItemName: { fontSize: 15, fontWeight: '700', color: '#1f2937', marginBottom: 4 },
  cartItemQty: { fontSize: 13, color: '#6b7280', fontWeight: '600' },
  cartNoteInput: { marginTop: 8, backgroundColor: '#f9fafb', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, fontSize: 12, color: '#1f2937' },
  cartCounterContainer: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#f3f4f6', borderRadius: 10, marginRight: 12 },
  counterBtn: { padding: 8 },
  counterText: { fontSize: 16, fontWeight: '700', color: '#1f2937', marginHorizontal: 8, minWidth: 20, textAlign: 'center' },
  removeBtn: { padding: 8, backgroundColor: '#fef2f2', borderRadius: 8 },
  remarksWrap: { marginTop: 14, marginBottom: 10 },
  remarksLabel: { fontSize: 13, fontWeight: '700', color: '#374151', marginBottom: 6 },
  remarksInput: { backgroundColor: '#f9fafb', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 12, padding: 12, fontSize: 13, color: '#1f2937', minHeight: 56, textAlignVertical: 'top' },
  cartFooter: { paddingTop: 16, borderTopWidth: 1, borderColor: '#f3f4f6' },
  cartGuardrailBox: { backgroundColor: '#fffbeb', borderWidth: 1, borderColor: '#fcd34d', borderRadius: 14, padding: 12, marginBottom: 12 },
  cartGuardrailRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  cartGuardrailTitle: { fontSize: 13, fontWeight: '800', color: '#92400e' },
  cartGuardrailText: { fontSize: 12, color: '#78350f', marginTop: 2, lineHeight: 17 },
  cartGuardrailBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: '#d97706', paddingVertical: 9, borderRadius: 10, marginTop: 10 },
  cartGuardrailBtnText: { color: '#ffffff', fontSize: 13, fontWeight: '800' },
  checkoutBtn: { backgroundColor: '#5138a1', paddingVertical: 16, borderRadius: 16, alignItems: 'center' },
  checkoutBtnDisabled: { backgroundColor: '#d1d5db' },
  checkoutBtnText: { color: '#ffffff', fontSize: 18, fontWeight: '700' },
});
