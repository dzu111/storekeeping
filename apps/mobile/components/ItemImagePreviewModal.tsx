import React, { useState } from 'react';
import {
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import {
  getItemColorHint,
  isPlaceholderItemImage,
  resolveItemImageUrl,
} from '../lib/itemImages';

type PreviewableItem = {
  id: number;
  item_code?: string | null;
  name: string;
  unit?: string | null;
  current_stock?: number | null;
  image_url?: string | null;
};

type ItemImagePreviewModalProps = {
  item: PreviewableItem | null;
  onClose: () => void;
  onRequest: (item: any) => void;
};

export default function ItemImagePreviewModal({
  item,
  onClose,
  onRequest,
}: ItemImagePreviewModalProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  const resolvedUrl = resolveItemImageUrl(item?.image_url, true);
  const showImage = Boolean(resolvedUrl) && failedUrl !== resolvedUrl;
  const isPlaceholder = isPlaceholderItemImage(item?.image_url);
  const colorHint = isPlaceholder ? getItemColorHint(item?.name) : null;
  const isWhiteSwatch = colorHint?.toLowerCase() === '#ffffff';
  const outOfStock = (item?.current_stock ?? 0) <= 0;

  return (
    <Modal
      visible={item !== null}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <Pressable style={styles.overlay} onPress={onClose}>
        <Pressable style={styles.card} onPress={() => {}}>
          {item && (
            <>
              <View style={styles.header}>
                <View style={styles.codePill}>
                  <Text style={styles.codePillText}>
                    {item.item_code || 'Katalog Stor'}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={onClose}
                  accessibilityLabel="Tutup pratonton gambar"
                  style={styles.closeIconBtn}
                >
                  <Feather name="x" size={20} color="#6b7280" />
                </TouchableOpacity>
              </View>

              <View style={styles.imageBox}>
                {showImage && resolvedUrl ? (
                  <Image
                    source={{ uri: resolvedUrl }}
                    resizeMode="contain"
                    onError={() => setFailedUrl(resolvedUrl)}
                    style={styles.image}
                  />
                ) : (
                  <View style={styles.fallbackCircle}>
                    <Feather name="package" size={34} color="#6d55b8" />
                  </View>
                )}

                {isPlaceholder && (
                  <View style={styles.placeholderPill}>
                    <Text style={styles.placeholderPillText}>Imej Ilustrasi</Text>
                  </View>
                )}

                {colorHint && (
                  <View
                    style={[
                      styles.colorDot,
                      { backgroundColor: colorHint },
                      isWhiteSwatch && styles.colorDotWhite,
                    ]}
                  />
                )}
              </View>

              <Text style={styles.itemName}>{item.name}</Text>
              <Text style={[styles.itemStock, outOfStock && styles.itemStockOut]}>
                {outOfStock
                  ? 'Habis Stok (Baki: 0)'
                  : `Baki: ${item.current_stock} ${item.unit || ''}`}
              </Text>

              <View style={styles.actions}>
                <TouchableOpacity
                  activeOpacity={0.75}
                  style={styles.closeBtn}
                  onPress={onClose}
                >
                  <Text style={styles.closeBtnText}>Tutup</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.75}
                  disabled={outOfStock}
                  style={[styles.requestBtn, outOfStock && styles.requestBtnDisabled]}
                  onPress={() => {
                    const target = item;
                    onClose();
                    onRequest(target);
                  }}
                >
                  <Text
                    style={[
                      styles.requestBtnText,
                      outOfStock && styles.requestBtnTextDisabled,
                    ]}
                  >
                    Mohon
                  </Text>
                </TouchableOpacity>
              </View>
            </>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(17, 24, 39, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#ffffff',
    borderRadius: 24,
    padding: 20,
    borderWidth: 1,
    borderColor: '#ede9fe',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.16,
    shadowRadius: 20,
    elevation: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  codePill: {
    backgroundColor: '#f5f3ff',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  codePillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#6d55b8',
  },
  closeIconBtn: {
    padding: 4,
  },
  imageBox: {
    width: '100%',
    aspectRatio: 1,
    maxHeight: 260,
    alignSelf: 'center',
    borderRadius: 20,
    backgroundColor: '#f6f4fb',
    borderWidth: 1,
    borderColor: '#ede9fe',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    position: 'relative',
    overflow: 'hidden',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  fallbackCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: '#ede9fe',
    alignItems: 'center',
    justifyContent: 'center',
  },
  placeholderPill: {
    position: 'absolute',
    bottom: 10,
    left: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    borderWidth: 1,
    borderColor: '#e5e7eb',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  placeholderPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#6b7280',
  },
  colorDot: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#ffffff',
  },
  colorDotWhite: {
    borderColor: '#cbd5e1',
  },
  itemName: {
    marginTop: 14,
    fontSize: 17,
    fontWeight: '800',
    color: '#1f2937',
    textAlign: 'center',
  },
  itemStock: {
    marginTop: 6,
    fontSize: 14,
    fontWeight: '700',
    color: '#5138a1',
    textAlign: 'center',
  },
  itemStockOut: {
    color: '#dc2626',
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 18,
  },
  closeBtn: {
    flex: 1,
    backgroundColor: '#f3f4f6',
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: 'center',
  },
  closeBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#4b5563',
  },
  requestBtn: {
    flex: 1,
    backgroundColor: '#5138a1',
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: 'center',
  },
  requestBtnDisabled: {
    backgroundColor: '#e5e7eb',
  },
  requestBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#ffffff',
  },
  requestBtnTextDisabled: {
    color: '#9ca3af',
  },
});
