import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  TextInput,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  LayoutAnimation,
  Platform,
  UIManager,
  RefreshControl,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import ItemThumbnail from '../components/ItemThumbnail';
import ItemImagePreviewModal from '../components/ItemImagePreviewModal';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const smoothLayoutAnim = {
  duration: 250,
  create: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
  update: { type: LayoutAnimation.Types.easeInEaseOut },
  delete: { type: LayoutAnimation.Types.easeInEaseOut, property: LayoutAnimation.Properties.opacity },
};

// Module-level cache so switching Home <-> Catalog is instant
let cachedSubcategories: any[] | null = null;
let cachedCatalogItems: any[] | null = null;

export function invalidateMobileCatalogCache() {
  cachedCatalogItems = null;
}

export default function CatalogScreen({
  activeCategory,
  openQuantityModal,
  refreshKey = 0,
}: any) {
  const [items, setItems] = useState<any[]>(cachedCatalogItems ?? []);
  const [filteredItems, setFilteredItems] = useState<any[]>(cachedCatalogItems ?? []);
  const [allSubcategories, setAllSubcategories] = useState<any[]>(cachedSubcategories ?? []);
  const [displaySubcategories, setDisplaySubcategories] = useState<any[]>([]);

  const [activeSubcategory, setActiveSubcategory] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [previewItem, setPreviewItem] = useState<any | null>(null);
  const [isLoading, setIsLoading] = useState(!cachedCatalogItems);
  const [refreshing, setRefreshing] = useState(false);

  const fetchCatalogData = useCallback(async (force = false) => {
    if (!force && cachedCatalogItems && cachedSubcategories) {
      setItems(cachedCatalogItems);
      setAllSubcategories(cachedSubcategories);
      setIsLoading(false);
      return;
    }

    if (!force && !cachedCatalogItems) setIsLoading(true);
    if (force) setRefreshing(true);

    const [subRes, itemRes] = await Promise.all([
      cachedSubcategories && !force
        ? Promise.resolve({ data: cachedSubcategories })
        : supabase
            .from('subcategories')
            .select('id, category_id, name')
            .order('sort_order', { ascending: true }),
      supabase
        .from('items')
        .select('id, item_code, name, current_stock, category_id, subcategory_id, unit, search_keywords, image_url')
        .eq('is_active', true)
        .order('name'),
    ]);

    if (subRes.data) {
      cachedSubcategories = subRes.data;
      setAllSubcategories(subRes.data);
    }
    if (itemRes.data) {
      cachedCatalogItems = itemRes.data;
      setItems(itemRes.data);
    }

    setIsLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    fetchCatalogData(refreshKey > 0);
  }, [fetchCatalogData, refreshKey]);

  useEffect(() => {
    let result = items;
    if (activeCategory !== null) result = result.filter((item) => item.category_id === activeCategory.id);
    if (activeSubcategory !== null) result = result.filter((item) => item.subcategory_id === activeSubcategory);
    if (searchQuery.trim() !== '') {
      const query = searchQuery.toLowerCase();
      result = result.filter(
        (item) =>
          item.name.toLowerCase().includes(query) ||
          (item.item_code && item.item_code.toLowerCase().includes(query)) ||
          (item.search_keywords && item.search_keywords.toLowerCase().includes(query))
      );
    }
    LayoutAnimation.configureNext(smoothLayoutAnim);
    setFilteredItems(result);
  }, [searchQuery, activeCategory, activeSubcategory, items]);

  useEffect(() => {
    LayoutAnimation.configureNext(smoothLayoutAnim);
    if (activeCategory === null) {
      setDisplaySubcategories([]);
    } else {
      setDisplaySubcategories(allSubcategories.filter((sub) => sub.category_id === activeCategory.id));
    }
    setActiveSubcategory(null);
  }, [activeCategory, allSubcategories]);

  const renderItem = ({ item }: { item: any }) => {
    const outOfStock = (item.current_stock ?? 0) <= 0;
    return (
      <View style={[styles.card, outOfStock && styles.cardOutOfStock]}>
        <ItemThumbnail
          imageUrl={item.image_url}
          itemName={item.name}
          variant="list"
          outOfStock={outOfStock}
          onPress={() => setPreviewItem(item)}
        />
        <View style={styles.cardInfo}>
          <View style={styles.codeRow}>
            <Text style={styles.itemCode}>{item.item_code}</Text>
            {outOfStock && (
              <View style={styles.outOfStockBadge}>
                <Text style={styles.outOfStockBadgeText}>Habis Stok</Text>
              </View>
            )}
          </View>
          <Text style={[styles.itemName, outOfStock && styles.itemNameDisabled]} numberOfLines={2}>
            {item.name}
          </Text>
          <Text style={[styles.itemStock, outOfStock && styles.itemStockEmpty]}>
            {outOfStock ? 'Baki: 0' : `Baki: ${item.current_stock} ${item.unit}`}
          </Text>
        </View>
        <TouchableOpacity
          activeOpacity={0.7}
          disabled={outOfStock}
          style={[styles.button, outOfStock && styles.buttonDisabled]}
          onPress={() => openQuantityModal(item)}
        >
          <Text style={[styles.buttonText, outOfStock && styles.buttonTextDisabled]}>Mohon</Text>
        </TouchableOpacity>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.searchContainer}>
        <View style={styles.searchWrapper}>
          <Feather name="search" size={20} color="#9ca3af" style={styles.searchIcon} />
          <TextInput
            style={styles.searchInput}
            placeholder="Cari item atau kod..."
            placeholderTextColor="#9ca3af"
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <Feather name="x-circle" size={18} color="#9ca3af" />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {displaySubcategories.length > 0 ? (
        <View style={styles.subcategoryContainer}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.categoryScroll}>
            <TouchableOpacity
              activeOpacity={0.7}
              style={[styles.categoryPill, activeSubcategory === null && styles.activePill]}
              onPress={() => {
                LayoutAnimation.configureNext(smoothLayoutAnim);
                setActiveSubcategory(null);
              }}
            >
              <Text style={[styles.categoryText, activeSubcategory === null && styles.activeText]}>Semua</Text>
            </TouchableOpacity>
            {displaySubcategories.map((sub) => (
              <TouchableOpacity
                key={sub.id}
                activeOpacity={0.7}
                style={[styles.categoryPill, activeSubcategory === sub.id && styles.activePill]}
                onPress={() => {
                  LayoutAnimation.configureNext(smoothLayoutAnim);
                  setActiveSubcategory(sub.id);
                }}
              >
                <Text style={[styles.categoryText, activeSubcategory === sub.id && styles.activeText]}>
                  {sub.name}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {isLoading ? (
        <ActivityIndicator size="large" color="#5138a1" style={{ marginTop: 50 }} />
      ) : (
        <FlatList
          data={filteredItems}
          keyExtractor={(item) => item.id.toString()}
          renderItem={renderItem}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => fetchCatalogData(true)}
              colors={['#5138a1']}
              tintColor="#5138a1"
            />
          }
          ListEmptyComponent={<Text style={styles.emptyText}>Tiada item dijumpai.</Text>}
        />
      )}

      <ItemImagePreviewModal
        item={previewItem}
        onClose={() => setPreviewItem(null)}
        onRequest={(it) => openQuantityModal(it)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f4effc' },
  searchContainer: { paddingHorizontal: 20, paddingVertical: 10, backgroundColor: '#f4effc' },
  searchWrapper: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#ffffff', borderRadius: 20, paddingHorizontal: 16, height: 50, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 2 },
  searchIcon: { marginRight: 10 },
  searchInput: { flex: 1, fontSize: 16, color: '#1f2937' },
  subcategoryContainer: { paddingBottom: 10, backgroundColor: '#f4effc' },
  categoryScroll: { paddingHorizontal: 20, gap: 8 },
  categoryPill: { paddingHorizontal: 16, paddingVertical: 8, backgroundColor: '#ffffff', borderRadius: 20, borderWidth: 1, borderColor: '#e5e7eb' },
  activePill: { backgroundColor: '#5138a1', borderColor: '#5138a1' },
  categoryText: { color: '#6b7280', fontWeight: '600' },
  activeText: { color: '#ffffff', fontWeight: 'bold' },
  list: { padding: 20, paddingBottom: 100 },
  card: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#ffffff', padding: 14, borderRadius: 16, marginBottom: 12, shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.05, shadowRadius: 6, elevation: 3 },
  cardOutOfStock: { opacity: 0.78, backgroundColor: '#f9fafb', borderWidth: 1, borderColor: '#e5e7eb' },
  cardInfo: { flex: 1, paddingRight: 10, justifyContent: 'center' },
  codeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  itemCode: { fontSize: 12, color: '#9ca3af', fontWeight: '600' },
  outOfStockBadge: { backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8 },
  outOfStockBadgeText: { fontSize: 11, fontWeight: '800', color: '#dc2626' },
  itemName: { fontSize: 15, fontWeight: '700', color: '#1f2937', marginTop: 3, lineHeight: 20 },
  itemNameDisabled: { color: '#6b7280' },
  itemStock: { fontSize: 13, color: '#5138a1', fontWeight: '700', marginTop: 4 },
  itemStockEmpty: { color: '#ef4444' },
  button: { backgroundColor: '#5138a1', alignSelf: 'center', justifyContent: 'center', paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12 },
  buttonDisabled: { backgroundColor: '#e5e7eb' },
  buttonText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  buttonTextDisabled: { color: '#9ca3af' },
  emptyText: { textAlign: 'center', marginTop: 40, color: '#9ca3af', fontSize: 16 },
});
